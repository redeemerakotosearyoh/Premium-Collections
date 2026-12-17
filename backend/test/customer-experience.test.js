import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import bcrypt from "bcryptjs";
import { CustomerIdentityStore } from "../src/customerIdentityStore.js";
import { LiveRoomStore } from "../src/liveRoomStore.js";
import { PushSubscriptionStore } from "../src/pushSubscriptionStore.js";
import { SharedLiveOperationsStore } from "../src/sharedLiveOperationsStore.js";

const require = createRequire(import.meta.url);
const webPush = require("web-push");
const temporaryDirectory = await mkdtemp(
  join(tmpdir(), "daavis-live-customer-test-"),
);
const testPassword = randomBytes(32).toString("base64url");
const ownerPassword = randomBytes(32).toString("base64url");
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
  PUSH_STORAGE_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  LIVE_ROOM_CONFIG_FILE: resolve(temporaryDirectory, "live-room.json"),
  LIVE_OPERATIONS_FILE: resolve(temporaryDirectory, "live-operations.json"),
  PUSH_SUBSCRIPTIONS_FILE: resolve(temporaryDirectory, "subscriptions.enc"),
};
const databaseRows = [];
const identityDatabaseRequests = [];
const identityStore = new CustomerIdentityStore({
  supabaseUrl: "https://project.example.invalid",
  serviceRoleKey: "test-server-only-key",
  fetchImpl: createSupabaseFetchStub(databaseRows, identityDatabaseRequests),
});
const liveRoomStore = new LiveRoomStore(environment.LIVE_ROOM_CONFIG_FILE);
const sharedLiveOperationsStore = new SharedLiveOperationsStore({
  filePath: environment.LIVE_OPERATIONS_FILE,
});
const pushSubscriptionStore = new PushSubscriptionStore({
  encryptionKey: environment.PUSH_STORAGE_ENCRYPTION_KEY,
  filePath: environment.PUSH_SUBSCRIPTIONS_FILE,
});
const liveStartTestEndpoint =
  "https://fcm.googleapis.com/fcm/send/live-start-test-token";
const acceptedPushMessages = [];
const pushClient = {
  setVapidDetails() {},
  async sendNotification(subscription, payload) {
    acceptedPushMessages.push({
      endpoint: subscription.endpoint,
      payload: JSON.parse(payload),
    });
  },
};
let scheduledVerificationStatus = "upcoming";
const { createApp } = await import("../src/server.js");
const server = createApp({
  env: environment,
  liveRoomStore,
  customerIdentityStore: identityStore,
  sharedLiveOperationsStore,
  pushSubscriptionStore,
  pushClient,
  youtubeLiveVerifier: async (videoId) =>
    videoId === "abcdefghijk"
      ? { status: "not_live" }
      : videoId === "dQw4w9WgXcQ" || videoId === "livevideo12"
        ? { status: "live" }
      : videoId === "scheduled11"
        ? { status: scheduledVerificationStatus }
      : videoId === "noembed1234"
        ? { status: "unavailable", reason: "not-embeddable" }
        : videoId === "missing1234"
          ? { status: "unavailable", reason: "video-unavailable" }
          : { status: "unavailable", reason: "not-configured" },
}).listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
let ownerTokenPromise = null;
let developerTokenPromise = null;

async function getYouTubeConnectionSnapshot() {
  const response = await fetch(`${origin}/api/live/youtube`);
  assert.equal(response.status, 200);
  const { connection } = await response.json();
  return connection
    ? { videoId: connection.videoId, updatedAt: connection.updatedAt }
    : null;
}

async function saveYouTubeConnection(token, body, expectedConnection) {
  const snapshot =
    arguments.length >= 3
      ? expectedConnection
      : await getYouTubeConnectionSnapshot();
  return fetch(`${origin}/api/live/youtube`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ...body, expectedConnection: snapshot }),
  });
}

async function endYouTubeConnection(token) {
  const expectedConnection = await getYouTubeConnectionSnapshot();
  return fetch(`${origin}/api/live/youtube`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ status: "ended", expectedConnection }),
  });
}

async function disconnectYouTubeConnection(token) {
  const expectedConnection = await getYouTubeConnectionSnapshot();
  return fetch(`${origin}/api/live/youtube`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ expectedConnection }),
  });
}

test("customer device identities are private, editable, and allow duplicate names", async () => {
  const firstResponse = await registerCustomer("@AmaStyle");
  assert.equal(firstResponse.status, 201);
  const firstPayload = await firstResponse.json();
  const firstCookie = firstResponse.headers.get("set-cookie");
  assert.ok(firstCookie);
  assert.match(firstCookie, /HttpOnly/i);
  assert.match(firstCookie, /SameSite=Lax/i);
  assert.match(firstCookie, /Path=\/api/i);
  const firstCredential = getCredential(firstCookie);
  assert.equal(firstPayload.customer.tiktokName, "@AmaStyle");
  assert.equal(typeof firstPayload.customer.id, "string");
  assert.equal(JSON.stringify(firstPayload).includes(firstCredential), false);

  const firstRow = databaseRows.find(
    (row) => row.id === firstPayload.customer.id,
  );
  assert.ok(firstRow);
  assert.equal(
    firstRow.device_token_hash,
    createHash("sha256").update(firstCredential).digest("hex"),
  );
  assert.notEqual(firstRow.device_token_hash, firstCredential);
  assert.equal(firstRow.metadata.registered_via, "customer-entry");

  const duplicateResponse = await registerCustomer("@AmaStyle");
  assert.equal(duplicateResponse.status, 201);
  const duplicatePayload = await duplicateResponse.json();
  assert.notEqual(duplicatePayload.customer.id, firstPayload.customer.id);

  const recognizedResponse = await fetch(`${origin}/api/customer/identity`, {
    headers: { Cookie: firstCookie.split(";")[0] },
  });
  assert.equal(recognizedResponse.status, 200);
  const recognizedPayload = await recognizedResponse.json();
  assert.equal(recognizedPayload.customer.id, firstPayload.customer.id);
  assert.equal(recognizedPayload.customer.tiktokName, "@AmaStyle");

  const editResponse = await fetch(`${origin}/api/customer/identity`, {
    method: "POST",
    headers: {
      Cookie: firstCookie.split(";")[0],
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ tiktokName: "AmaStyleNew" }),
  });
  assert.equal(editResponse.status, 200);
  const editedCustomer = (await editResponse.json()).customer;
  assert.equal(editedCustomer.id, firstPayload.customer.id);
  assert.equal(editedCustomer.tiktokName, "AmaStyleNew");

  const duplicateRecognition = await fetch(
    `${origin}/api/customer/identity`,
    { headers: { Cookie: duplicateResponse.headers.get("set-cookie").split(";")[0] } },
  );
  assert.equal(
    (await duplicateRecognition.json()).customer.tiktokName,
    "@AmaStyle",
  );

  const invalidName = await registerCustomer("  ");
  assert.equal(invalidName.status, 400);
});

test("share intents are not recorded through the live-room API", async () => {
  const response = await fetch(`${origin}/api/live-room/share`, {
    method: "POST",
  });
  assert.equal(response.status, 404);
});

test("customer identity database requests use the shared bounded timeout", async () => {
  let requestSignal;
  const timedStore = new CustomerIdentityStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "test-server-only-key",
    requestTimeoutMs: 5,
    fetchImpl: (_input, init) =>
      new Promise((_resolve, reject) => {
        requestSignal = init.signal;
        requestSignal.addEventListener(
          "abort",
          () => {
            const error = new Error("Request aborted.");
            error.name = "AbortError";
            reject(error);
          },
          { once: true },
        );
      }),
  });

  await assert.rejects(timedStore.create("@Timeout"), { name: "AbortError" });
  assert.equal(requestSignal.aborted, true);
});

test("customer snapshot reads do not write last-seen timestamps", async () => {
  const registration = await registerCustomer("@ReadOnlySnapshot");
  assert.equal(registration.status, 201);
  const cookie = registration.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);

  const requestStart = identityDatabaseRequests.length;
  const snapshot = await fetch(`${origin}/api/live-room/operations`, {
    headers: { Cookie: cookie },
  });
  assert.equal(snapshot.status, 200);
  assert.deepEqual(
    identityDatabaseRequests.slice(requestStart).map(({ method }) => method),
    ["GET"],
  );
});

test("legacy local connections marked live are exposed as unverified", async () => {
  const updatedAt = new Date().toISOString();
  const legacyPath = resolve(temporaryDirectory, "legacy-live-room.json");
  await writeFile(
    legacyPath,
    JSON.stringify({
      videoId: "dQw4w9WgXcQ",
      status: "live",
      verifiedAt: updatedAt,
      updatedAt,
      updatedBy: "business-owner",
      updatedByIdentity: "demo-owner",
    }),
  );

  const legacyStore = new LiveRoomStore(legacyPath);
  assert.deepEqual(await legacyStore.getYouTubeConnection(), {
    videoId: "dQw4w9WgXcQ",
    status: "unverified",
    verifiedAt: null,
    updatedAt,
    updatedBy: "business-owner",
  });
});

test("a confirmed non-live YouTube video cannot open the customer session", async () => {
  const ownerToken = await loginOwner();
  const response = await saveYouTubeConnection(ownerToken, {
    videoId: "abcdefghijk",
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.connection.status, "not_live");

  const startResponse = await updateSession(ownerToken, "start");
  assert.equal(startResponse.status, 409);
  assert.match((await startResponse.json()).error, /not live yet/i);

  const sessionResponse = await fetch(`${origin}/api/live-room/session`);
  assert.equal((await sessionResponse.json()).session.status, "offline");
});

test("scheduled broadcasts wait for YouTube recheck before opening the customer session", async () => {
  const ownerToken = await loginOwner();
  const unauthenticatedRecheck = await fetch(
    `${origin}/api/live/youtube/verify`,
    { method: "POST" },
  );
  assert.equal(unauthenticatedRecheck.status, 401);

  const connectionResponse = await saveYouTubeConnection(ownerToken, {
    videoId: "scheduled11",
  });
  assert.equal(connectionResponse.status, 200);
  assert.equal(
    (await connectionResponse.json()).connection.status,
    "upcoming",
  );

  const prematureStart = await updateSession(ownerToken, "start");
  assert.equal(prematureStart.status, 409);
  assert.match((await prematureStart.json()).error, /scheduled.*waiting/i);

  scheduledVerificationStatus = "live";
  const liveVerification = await fetch(`${origin}/api/live/youtube/verify`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(liveVerification.status, 200);
  assert.equal(
    (await liveVerification.json()).connection.status,
    "live",
  );
  assert.equal(
    (await (await fetch(`${origin}/api/live/youtube`)).json()).connection
      .status,
    "live",
  );
  await reportPlayingPreview(ownerToken, "scheduled11");

  scheduledVerificationStatus = "ended";
  const staleLiveStart = await updateSession(ownerToken, "start");
  assert.equal(staleLiveStart.status, 409);
  assert.match((await staleLiveStart.json()).error, /broadcast has ended/i);
  assert.equal(
    (await (await fetch(`${origin}/api/live/youtube`)).json()).connection
      .status,
    "ended",
  );

  scheduledVerificationStatus = "live";
  const reliveVerification = await fetch(`${origin}/api/live/youtube/verify`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(reliveVerification.status, 200);
  await reportPlayingPreview(ownerToken, "scheduled11");
  const started = await updateSession(ownerToken, "start");
  assert.equal(started.status, 200);
  assert.equal((await started.json()).session.status, "live");

  scheduledVerificationStatus = "ended";
  const endedVerification = await fetch(
    `${origin}/api/live/youtube/verify`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${ownerToken}` },
    },
  );
  assert.equal(endedVerification.status, 200);
  assert.equal(
    (await endedVerification.json()).connection.status,
    "ended",
  );
  assert.equal(
    (await (await fetch(`${origin}/api/live-room/session`)).json()).session
      .status,
    "live",
  );
  const explicitEnd = await updateSession(ownerToken, "end");
  assert.equal(explicitEnd.status, 200);
  assert.equal((await explicitEnd.json()).session.status, "offline");
  scheduledVerificationStatus = "upcoming";
});

test("YouTube URL submissions are validated server-side before persistence", async () => {
  const ownerToken = await loginOwner();
  const validResponse = await saveYouTubeConnection(ownerToken, {
      youtubeUrl: "https://www.youtube.com/live/abcDEF_1234?si=tracking",
  });
  assert.equal(validResponse.status, 200);
  const saved = await validResponse.json();
  assert.equal(saved.connection.videoId, "abcDEF_1234");
  assert.equal(saved.connection.status, "unverified");
  assert.deepEqual(saved.verification, {
    status: "unavailable",
    reason: "not-configured",
  });

  const recoveredResponse = await fetch(`${origin}/api/live-room/youtube`);
  assert.equal(
    (await recoveredResponse.json()).connection.videoId,
    "abcDEF_1234",
  );

  const viewerLinkResponse = await saveYouTubeConnection(ownerToken, {
    youtubeUrl: "www.youtube.com/live/abcDEF_1234?si=tracking",
  });
  assert.equal(viewerLinkResponse.status, 200);
  assert.equal(
    (await viewerLinkResponse.json()).connection.videoId,
    "abcDEF_1234",
  );

  const studioLinkResponse = await saveYouTubeConnection(ownerToken, {
    youtubeUrl: "https://studio.youtube.com/video/abcDEF_1234/livestreaming",
  });
  assert.equal(studioLinkResponse.status, 400);
  assert.match((await studioLinkResponse.json()).error, /viewer-facing/);

  for (const youtubeUrl of [
    "https://www.youtube.com/watch?v=abcDEF_1234&feature=share",
    "https://youtu.be/abcDEF_1234",
  ]) {
    const pastedLinkResponse = await saveYouTubeConnection(ownerToken, {
      youtubeUrl,
    });
    assert.equal(pastedLinkResponse.status, 200);
    assert.equal(
      (await pastedLinkResponse.json()).connection.videoId,
      "abcDEF_1234",
    );
  }

  const invalidUrl = await saveYouTubeConnection(ownerToken, {
    youtubeUrl: "https://youtube.com.evil/watch?v=dQw4w9WgXcQ",
  });
  assert.equal(invalidUrl.status, 400);
  assert.match((await invalidUrl.json()).error, /viewer-facing/);

  for (const [youtubeUrl, videoId, reason] of [
    ["https://www.youtube.com/watch?v=noembed1234", "noembed1234", "not-embeddable"],
    ["https://www.youtube.com/watch?v=missing1234", "missing1234", "video-unavailable"],
  ]) {
    const response = await saveYouTubeConnection(ownerToken, { youtubeUrl });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.connection.videoId, videoId);
    assert.equal(payload.connection.status, "unavailable");
    assert.deepEqual(payload.verification, { status: "unavailable", reason });
  }

  const unchangedResponse = await fetch(`${origin}/api/live/youtube`);
  assert.equal(
    (await unchangedResponse.json()).connection.videoId,
    "missing1234",
  );
  const disconnected = await disconnectYouTubeConnection(ownerToken);
  assert.equal(disconnected.status, 200);
});

test("shared session start requires a verified YouTube broadcast and remains independent of broadcast controls", async () => {
  const notificationsBefore = acceptedPushMessages.length;
  await pushSubscriptionStore.upsert({
    endpoint: liveStartTestEndpoint,
    expirationTime: null,
    keys: {
      p256dh: Buffer.alloc(65, 1).toString("base64url"),
      auth: Buffer.alloc(16, 2).toString("base64url"),
    },
  });
  const ownerToken = await loginOwner();
  const developerToken = await loginDeveloper();
  assert.equal(acceptedPushMessages.length, notificationsBefore);

  const initialSession = await fetch(`${origin}/api/live-room/session`);
  const initialSessionPayload = await initialSession.json();
  assert.equal(initialSessionPayload.session.status, "offline");
  assert.equal(initialSessionPayload.session.entryVerification, null);

  const unauthorizedStart = await fetch(
    `${origin}/api/live-room/session/start`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        operatorConfirmed: true,
        playerReady: true,
        playerStatus: "playing",
      }),
    },
  );
  assert.equal(unauthorizedStart.status, 401);

  const unauthenticatedPlayerReadiness = await fetch(
    `${origin}/api/live/youtube/player-readiness`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        videoId: "dQw4w9WgXcQ",
        playerInstanceId: randomUUID(),
        sequence: 1,
        status: "playing",
      }),
    },
  );
  assert.equal(unauthenticatedPlayerReadiness.status, 401);

  const missingVideoStart = await updateSession(ownerToken, "start");
  assert.equal(missingVideoStart.status, 409);

  const unverifiedResponse = await saveYouTubeConnection(ownerToken, {
    videoId: "unverified1",
  });
  assert.equal(unverifiedResponse.status, 200);
  const unverified = await unverifiedResponse.json();
  assert.equal(unverified.connection.status, "unverified");
  assert.equal(unverified.connection.verifiedAt, null);
  assert.equal(acceptedPushMessages.length, notificationsBefore);

  const readinessWhileUnverified = await reportPlayerReadiness(
    ownerToken,
    "unverified1",
    "checking",
    randomUUID(),
    1,
  );
  assert.equal(readinessWhileUnverified.status, 202);
  const unverifiedReadiness = await readinessWhileUnverified.json();
  assert.equal(unverifiedReadiness.accepted, false);
  assert.equal(unverifiedReadiness.stale, true);
  assert.equal(unverifiedReadiness.reason, "connection-unverified");

  const unverifiedStart = await updateSession(ownerToken, "start");
  assert.equal(unverifiedStart.status, 409);
  assert.match(
    (await unverifiedStart.json()).error,
    /verification is not configured/i,
  );
  const manualStartBypass = await fetch(
    `${origin}/api/live-room/session/start`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        operatorConfirmed: true,
        playerReady: true,
        playerStatus: "playing",
      }),
    },
  );
  assert.equal(manualStartBypass.status, 409);
  const refusedSession = (
    await (await fetch(`${origin}/api/live-room/session`)).json()
  ).session;
  assert.equal(refusedSession.status, "offline");
  assert.equal(refusedSession.entryVerification, null);

  const connectionResponse = await saveYouTubeConnection(ownerToken, {
    videoId: "dQw4w9WgXcQ",
  });
  assert.equal(connectionResponse.status, 200);
  const connected = await connectionResponse.json();
  assert.equal(connected.connection.status, "live");
  assert.ok(connected.connection.verifiedAt);
  assert.equal(acceptedPushMessages.length, notificationsBefore);

  liveRoomStore.reportYouTubeReadiness = async () => {
    const error = new Error("Supabase request failed (HTTP 400).");
    error.supabaseCode = "P0001";
    throw error;
  };
  try {
    const staleConnectionRace = await reportPlayerReadiness(
      ownerToken,
      "dQw4w9WgXcQ",
      "checking",
      randomUUID(),
      1,
    );
    assert.equal(staleConnectionRace.status, 202);
    const staleReadiness = await staleConnectionRace.json();
    assert.equal(staleReadiness.accepted, false);
    assert.equal(staleReadiness.stale, true);
    assert.equal(staleReadiness.reason, "connection-changed");
  } finally {
    delete liveRoomStore.reportYouTubeReadiness;
  }

  const fakeReadyStart = await fetch(
    `${origin}/api/live-room/session/start`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        operatorConfirmed: true,
        playerReady: true,
        playerStatus: "playing",
      }),
    },
  );
  assert.equal(fakeReadyStart.status, 409);
  assert.match((await fakeReadyStart.json()).error, /not currently playing/i);
  const mismatchedPlayerReport = await reportPlayerReadiness(
    ownerToken,
    "othervideo1",
    "playing",
    randomUUID(),
    1,
  );
  assert.equal(mismatchedPlayerReport.status, 202);
  const checkingOnly = await reportPlayerReadiness(
    ownerToken,
    "dQw4w9WgXcQ",
    "ready",
    randomUUID(),
    1,
  );
  assert.equal(checkingOnly.status, 200);
  const readyButNotPlaying = await updateSession(ownerToken, "start");
  assert.equal(readyButNotPlaying.status, 409);
  assert.match((await readyButNotPlaying.json()).error, /not currently playing/i);

  let readinessPlayerId = await reportPlayingPreview(
    ownerToken,
    "dQw4w9WgXcQ",
  );
  const actualDateNow = Date.now;
  let staleLeaseStart;
  try {
    Date.now = () => actualDateNow() + 46_000;
    staleLeaseStart = await updateSession(ownerToken, "start");
  } finally {
    Date.now = actualDateNow;
  }
  assert.equal(staleLeaseStart.status, 409);
  assert.match((await staleLeaseStart.json()).error, /not currently playing/i);
  try {
    Date.now = () => actualDateNow() + 46_000;
    readinessPlayerId = await reportPlayingPreview(ownerToken, "dQw4w9WgXcQ");
  } finally {
    Date.now = actualDateNow;
  }
  const startedSessionResponse = await updateSession(ownerToken, "start");
  assert.equal(startedSessionResponse.status, 200);
  const startedSession = (await startedSessionResponse.json()).session;
  assert.equal(startedSession.status, "live");
  assert.equal(startedSession.entryVerification, "youtube-confirmed");
  assert.equal(startedSession.videoId, "dQw4w9WgXcQ");
  const startedSessionId = startedSession.sessionId;
  assert.equal(acceptedPushMessages.length, notificationsBefore + 1);
  assert.equal(
    acceptedPushMessages.at(-1).payload.title,
    "We're live on Premium Collections!",
  );
  assert.equal(
    acceptedPushMessages.at(-1).payload.data.sessionId,
    startedSessionId,
  );
  const repeatedStart = await updateSession(ownerToken, "start");
  assert.equal(repeatedStart.status, 200);
  assert.equal(
    (await repeatedStart.json()).session.sessionId,
    startedSessionId,
  );
  assert.equal(acceptedPushMessages.length, notificationsBefore + 1);

  const streamCustomer = await registerCustomer("@StreamTester");
  assert.equal(streamCustomer.status, 201);
  const streamCustomerCookie = streamCustomer.headers
    .get("set-cookie")
    .split(";")[0];
  const streamClientId = randomUUID();
  const entryHeartbeat = await fetch(
    `${origin}/api/live-room/viewer/heartbeat`,
    {
      method: "POST",
      headers: {
        Cookie: streamCustomerCookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sessionId: startedSessionId,
        clientId: streamClientId,
      }),
    },
  );
  assert.equal(entryHeartbeat.status, 200);

  const activeRoomState = JSON.parse(
    await readFile(environment.LIVE_ROOM_CONFIG_FILE, "utf8"),
  );
  activeRoomState.connection.verifiedAt = new Date(
    Date.now() - 30 * 60_000,
  ).toISOString();
  await writeFile(
    environment.LIVE_ROOM_CONFIG_FILE,
    JSON.stringify(activeRoomState),
  );
  const longRunningConnection = (
    await (await fetch(`${origin}/api/live/youtube`)).json()
  ).connection;
  assert.equal(longRunningConnection.status, "live");
  const longRunningPlayback = await reportPlayerReadiness(
    ownerToken,
    "dQw4w9WgXcQ",
    "playing",
    readinessPlayerId,
    4,
  );
  assert.equal(longRunningPlayback.status, 200);
  assert.equal((await longRunningPlayback.json()).accepted, true);
  const rejoinAfterLongRun = await fetch(
    `${origin}/api/live-room/viewer/heartbeat`,
    {
      method: "POST",
      headers: {
        Cookie: streamCustomerCookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sessionId: startedSessionId,
        clientId: randomUUID(),
      }),
    },
  );
  assert.equal(rejoinAfterLongRun.status, 200);
  assert.equal(
    (
      await (await fetch(`${origin}/api/live-room/session`)).json()
    ).session.entryVerification,
    "youtube-confirmed",
  );

  const playbackFailure = await reportPlayerReadiness(
    ownerToken,
    "dQw4w9WgXcQ",
    "error",
    readinessPlayerId,
    5,
  );
  assert.equal(playbackFailure.status, 200);
  const unavailableSession = (
    await (await fetch(`${origin}/api/live-room/session`)).json()
  ).session;
  assert.equal(unavailableSession.status, "live");
  assert.equal(unavailableSession.playbackReady, false);
  assert.equal(unavailableSession.entryVerification, null);
  const viewerDuringPlaybackRecovery = await fetch(
    `${origin}/api/live-room/viewer/heartbeat`,
    {
      method: "POST",
      headers: {
        Cookie: streamCustomerCookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sessionId: startedSessionId,
        clientId: randomUUID(),
      }),
    },
  );
  assert.equal(viewerDuringPlaybackRecovery.status, 200);
  const commentDuringPlaybackRecovery = await fetch(
    `${origin}/api/live-room/messages`,
    {
      method: "POST",
      headers: {
        Cookie: streamCustomerCookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: "I can still comment while the video reconnects",
        requestId: randomUUID(),
      }),
    },
  );
  assert.equal(commentDuringPlaybackRecovery.status, 201);

  const playbackRecovery = await reportPlayerReadiness(
    ownerToken,
    "dQw4w9WgXcQ",
    "playing",
    readinessPlayerId,
    6,
  );
  assert.equal(playbackRecovery.status, 200);
  const recoveredSession = (
    await (await fetch(`${origin}/api/live-room/session`)).json()
  ).session;
  assert.equal(recoveredSession.playbackReady, true);
  assert.equal(recoveredSession.entryVerification, "youtube-confirmed");
  const stalePlaybackFailure = await reportPlayerReadiness(
    ownerToken,
    "dQw4w9WgXcQ",
    "error",
    readinessPlayerId,
    4,
  );
  assert.equal(stalePlaybackFailure.status, 200);
  assert.equal((await stalePlaybackFailure.json()).accepted, false);
  const stillReadySession = (
    await (await fetch(`${origin}/api/live-room/session`)).json()
  ).session;
  assert.equal(stillReadySession.playbackReady, true);
  const recoveredViewer = await fetch(
    `${origin}/api/live-room/viewer/heartbeat`,
    {
      method: "POST",
      headers: {
        Cookie: streamCustomerCookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sessionId: startedSessionId,
        clientId: randomUUID(),
      }),
    },
  );
  assert.equal(recoveredViewer.status, 200);
  const recoveredViewerPayload = await recoveredViewer.json();
  const repeatedViewer = await fetch(
    `${origin}/api/live-room/viewer/heartbeat`,
    {
      method: "POST",
      headers: {
        Cookie: streamCustomerCookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sessionId: startedSessionId,
        clientId: streamClientId,
      }),
    },
  );
  assert.equal(repeatedViewer.status, 200);
  assert.equal(
    (await repeatedViewer.json()).viewerCount,
    recoveredViewerPayload.viewerCount,
  );

  const ownerPaused = await updateSession(ownerToken, "pause");
  assert.equal(ownerPaused.status, 410);
  assert.equal(acceptedPushMessages.length, notificationsBefore + 1);
  assert.equal(
    (await ownerPaused.json()).code,
    "LIVE_PLAYBACK_PAUSE_REMOVED",
  );
  const ownerPausedSharedState = (
    await (await fetch(`${origin}/api/live-room/session`)).json()
  ).session;
  assert.equal("isPaused" in ownerPausedSharedState, false);
  const developerResumed = await updateSession(developerToken, "resume");
  assert.equal(developerResumed.status, 410);
  assert.equal(acceptedPushMessages.length, notificationsBefore + 1);
  const developerResumedSharedState = (
    await (await fetch(`${origin}/api/live-room/session`)).json()
  ).session;
  assert.equal("isPaused" in developerResumedSharedState, false);

  const changedVideoWhileLive = await saveYouTubeConnection(ownerToken, {
    videoId: "othervideo1",
  });
  assert.equal(changedVideoWhileLive.status, 409);

  await liveRoomStore.setYouTubeConnection(
    "othervideo1",
    "business-owner",
    "demo-owner",
  );
  const mismatchedSession = (
    await (await fetch(`${origin}/api/live-room/session`)).json()
  ).session;
  assert.equal(mismatchedSession.status, "live");
  assert.equal(mismatchedSession.videoId, "dQw4w9WgXcQ");
  assert.equal(mismatchedSession.entryVerification, null);

  assert.equal(
    (await updateSession(ownerToken, "end")).status,
    200,
  );
  assert.equal(acceptedPushMessages.length, notificationsBefore + 1);
  const endedSession = (
    await (await fetch(`${origin}/api/live-room/session`)).json()
  ).session;
  assert.equal(endedSession.status, "offline");
  assert.equal(endedSession.entryVerification, null);
  await pushSubscriptionStore.remove(liveStartTestEndpoint);

  const updatedOfflinePreview = await saveYouTubeConnection(ownerToken, {
    videoId: "livevideo12",
  });
  assert.equal(updatedOfflinePreview.status, 200);
  const currentVideoReadiness = await reportPlayerReadiness(
    ownerToken,
    "livevideo12",
    "playing",
    randomUUID(),
    1,
  );
  assert.equal(currentVideoReadiness.status, 200);
  const offlinePreviewSession = (await currentVideoReadiness.json()).session;
  assert.equal(offlinePreviewSession.status, "offline");
  assert.equal(offlinePreviewSession.videoId, "dQw4w9WgXcQ");
  assert.equal(offlinePreviewSession.playbackStatus, "playing");

  const restoredUnverifiedConnection = await saveYouTubeConnection(ownerToken, {
    videoId: "unverified1",
  });
  assert.equal(restoredUnverifiedConnection.status, 200);
  const staleReadinessStart = await fetch(
    `${origin}/api/live-room/session/start`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        operatorConfirmed: true,
        playerReady: true,
        playerStatus: "playing",
      }),
    },
  );
  assert.equal(staleReadinessStart.status, 409);

  const liveConnectionResponse = await saveYouTubeConnection(ownerToken, {
    videoId: "dQw4w9WgXcQ",
  });

  assert.equal(liveConnectionResponse.status, 200);
  const liveConnected = await liveConnectionResponse.json();
  assert.equal(liveConnected.connection.videoId, "dQw4w9WgXcQ");
  assert.equal(liveConnected.connection.status, "live");
  assert.ok(liveConnected.connection.verifiedAt);
  await reportPlayingPreview(ownerToken, "dQw4w9WgXcQ");
  const storedLiveRoom = JSON.parse(
    await readFile(environment.LIVE_ROOM_CONFIG_FILE, "utf8"),
  );
  storedLiveRoom.connection.verifiedAt = new Date(
    Date.now() - 6 * 60_000,
  ).toISOString();
  await writeFile(
    environment.LIVE_ROOM_CONFIG_FILE,
    JSON.stringify(storedLiveRoom),
  );
  const staleConnection = await (
    await fetch(`${origin}/api/live/youtube`)
  ).json();
  assert.equal(staleConnection.connection.status, "unverified");

  const eventsResponse = await fetch(
    `${origin}/api/live-room/session/events`,
  );
  assert.equal(eventsResponse.status, 200);
  const reader = eventsResponse.body.getReader();
  try {
    const initialEvent = await readSseEvent(reader);
    assert.equal(initialEvent.session.status, "offline");
    assert.equal(initialEvent.session.entryVerification, null);

    const startResponse = await updateSession(ownerToken, "start");
    assert.equal(startResponse.status, 200);
    const started = await startResponse.json();
    assert.equal(started.changed, true);
    assert.equal(started.session.status, "live");
    assert.equal(started.session.updatedBy, "business-owner");
    assert.equal(started.session.videoId, "dQw4w9WgXcQ");
    assert.equal(started.session.entryVerification, "youtube-confirmed");
    assert.equal("isPaused" in started.session, false);
    assert.match(
      started.session.sessionId,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    assert.equal(started.notifications.status, "attempted");
    assert.equal(started.notifications.subscribed, 0);
    assert.equal((await readSseEvent(reader)).session.sessionId, started.session.sessionId);

    const getConnection = liveRoomStore.getYouTubeConnection;
    const getReadiness = liveRoomStore.getYouTubeReadinessStatus;
    liveRoomStore.getYouTubeConnection = async () => {
      throw new Error("Injected YouTube connection lookup failure.");
    };
    liveRoomStore.getYouTubeReadinessStatus = async () => {
      throw new Error("Injected YouTube readiness lookup failure.");
    };
    try {
      const discovery = await fetch(`${origin}/api/live-room/session`);
      assert.equal(discovery.status, 200);
      assert.equal(discovery.headers.get("cache-control"), "no-store");
      const current = (await discovery.json()).session;
      assert.equal(current.status, "live");
      assert.equal(current.sessionId, started.session.sessionId);
      assert.equal(current.playbackReady, false);
      assert.equal(current.entryVerification, null);
    } finally {
      liveRoomStore.getYouTubeConnection = getConnection;
      liveRoomStore.getYouTubeReadinessStatus = getReadiness;
    }

    const reconnectedResponse = await fetch(
      `${origin}/api/live-room/session/events`,
    );
    assert.equal(reconnectedResponse.status, 200);
    const reconnectedReader = reconnectedResponse.body.getReader();
    try {
      const reconnectedSnapshot = await readSseEvent(reconnectedReader);
      assert.equal(reconnectedSnapshot.session.sessionId, started.session.sessionId);
      assert.equal(reconnectedSnapshot.session.playbackReady, true);
    } finally {
      await reconnectedReader.cancel();
    }

    const pauseInteractionCustomer = await registerCustomer("@PauseTester");
    assert.ok(pauseInteractionCustomer.ok);
    const pauseInteractionCustomerCookie = pauseInteractionCustomer.headers
      .get("set-cookie")
      .split(";")[0];
    const pauseInteractionHeaders = {
      Cookie: pauseInteractionCustomerCookie,
      "Content-Type": "application/json",
    };
    const existingViewerClientId = randomUUID();
    const newViewerClientId = randomUUID();
    const initialViewerHeartbeat = await fetch(
      `${origin}/api/live-room/viewer/heartbeat`,
      {
        method: "POST",
        headers: pauseInteractionHeaders,
        body: JSON.stringify({
          sessionId: started.session.sessionId,
          clientId: existingViewerClientId,
        }),
      },
    );
    assert.equal(initialViewerHeartbeat.status, 200);

    const duplicateStart = await updateSession(ownerToken, "start");
    const duplicateStartPayload = await duplicateStart.json();
    assert.equal(duplicateStartPayload.changed, false);
    assert.equal(duplicateStartPayload.notifications.status, "not-sent");

    const unauthorizedPause = await fetch(
      `${origin}/api/live-room/session/pause`,
      { method: "POST" },
    );
    assert.equal(unauthorizedPause.status, 410);

    const removedPauseResponse = await updateSession(ownerToken, "pause");
    assert.equal(removedPauseResponse.status, 410);
    assert.equal(
      (await removedPauseResponse.json()).code,
      "LIVE_PLAYBACK_PAUSE_REMOVED",
    );

    const existingViewerHeartbeatDuringPause = await fetch(
      `${origin}/api/live-room/viewer/heartbeat`,
      {
        method: "POST",
        headers: pauseInteractionHeaders,
        body: JSON.stringify({
          sessionId: started.session.sessionId,
          clientId: existingViewerClientId,
        }),
      },
    );
    assert.equal(existingViewerHeartbeatDuringPause.status, 200);

    const newViewerHeartbeatDuringPause = await fetch(
      `${origin}/api/live-room/viewer/heartbeat`,
      {
        method: "POST",
        headers: pauseInteractionHeaders,
        body: JSON.stringify({
          sessionId: started.session.sessionId,
          clientId: newViewerClientId,
        }),
      },
    );
    assert.equal(newViewerHeartbeatDuringPause.status, 200);

    const pausedComment = await fetch(`${origin}/api/live-room/messages`, {
      method: "POST",
      headers: pauseInteractionHeaders,
      body: JSON.stringify({
        message: "This comment should remain active.",
        requestId: randomUUID(),
      }),
    });
    assert.equal(pausedComment.status, 201);

    const pausedReaction = await fetch(`${origin}/api/live-room/reactions`, {
      method: "POST",
      headers: pauseInteractionHeaders,
      body: JSON.stringify({ emoji: "👏" }),
    });
    assert.equal(pausedReaction.status, 201);

    const pausedLike = await fetch(`${origin}/api/live-room/likes`, {
      method: "POST",
      headers: pauseInteractionHeaders,
      body: JSON.stringify({
        sessionId: started.session.sessionId,
        requestId: randomUUID(),
      }),
    });
    assert.equal(pausedLike.status, 200);

    const youtubeDuringPauseResponse = await fetch(`${origin}/api/live/youtube`);
    assert.equal(youtubeDuringPauseResponse.status, 200);
    const youtubeDuringPause = (
      await youtubeDuringPauseResponse.json()
    ).connection;
    assert.equal(youtubeDuringPause.videoId, "dQw4w9WgXcQ");
    assert.equal(youtubeDuringPause.status, "live");

    const duplicatePause = await updateSession(developerToken, "pause");
    assert.equal(duplicatePause.status, 410);

    const resumedResponse = await updateSession(developerToken, "resume");
    assert.equal(resumedResponse.status, 410);

    const newViewerHeartbeatAfterResume = await fetch(
      `${origin}/api/live-room/viewer/heartbeat`,
      {
        method: "POST",
        headers: pauseInteractionHeaders,
        body: JSON.stringify({
          sessionId: started.session.sessionId,
          clientId: newViewerClientId,
        }),
      },
    );
    assert.equal(newViewerHeartbeatAfterResume.status, 200);

    await new Promise((resolveDelay) => setTimeout(resolveDelay, 810));
    const resumedComment = await fetch(`${origin}/api/live-room/messages`, {
      method: "POST",
      headers: pauseInteractionHeaders,
      body: JSON.stringify({
        message: "Comments work after resuming.",
        requestId: randomUUID(),
      }),
    });
    assert.equal(
      resumedComment.status,
      201,
      JSON.stringify(await resumedComment.json()),
    );

    const resumedReaction = await fetch(`${origin}/api/live-room/reactions`, {
      method: "POST",
      headers: pauseInteractionHeaders,
      body: JSON.stringify({ emoji: "👏" }),
    });
    assert.equal(resumedReaction.status, 201);

    const resumedLike = await fetch(`${origin}/api/live-room/likes`, {
      method: "POST",
      headers: pauseInteractionHeaders,
      body: JSON.stringify({
        sessionId: started.session.sessionId,
        requestId: randomUUID(),
      }),
    });
    assert.equal(resumedLike.status, 200);

    const endResponse = await updateSession(developerToken, "end");
    assert.equal(endResponse.status, 200);
    const ended = await endResponse.json();
    assert.equal(ended.changed, true);
    assert.equal(ended.session.status, "offline");
    assert.equal(ended.session.entryVerification, null);
    assert.equal("isPaused" in ended.session, false);
    assert.equal(ended.session.updatedBy, "developer");
    assert.equal((await readSseEvent(reader)).session.status, "offline");
    for (const headers of [
      { Cookie: streamCustomerCookie },
      { Authorization: `Bearer ${ownerToken}` },
      { Authorization: `Bearer ${developerToken}` },
    ]) {
      const endedSnapshotResponse = await fetch(
        `${origin}/api/live-room/operations`,
        { headers },
      );
      assert.equal(endedSnapshotResponse.status, 200);
      const endedSnapshot = await endedSnapshotResponse.json();
      assert.deepEqual(endedSnapshot.messages, []);
      assert.equal(endedSnapshot.hasOlderMessages, false);
    }

    const endedCustomerComment = await fetch(
      `${origin}/api/live-room/messages`,
      {
        method: "POST",
        headers: pauseInteractionHeaders,
        body: JSON.stringify({ message: "This comment follows the end." }),
      },
    );
    assert.equal(endedCustomerComment.status, 409);
    assert.match((await endedCustomerComment.json()).error, /offline/i);

    const youtubeAfterEndResponse = await fetch(`${origin}/api/live/youtube`);
    assert.equal(youtubeAfterEndResponse.status, 200);
    const youtubeAfterEnd = (await youtubeAfterEndResponse.json()).connection;
    assert.equal(youtubeAfterEnd.videoId, "dQw4w9WgXcQ");
    assert.equal(youtubeAfterEnd.status, "live");
  } finally {
    await reader.cancel();
    if ((await liveRoomStore.getLiveSession()).status === "live") {
      const cleanupResponse = await updateSession(developerToken, "end");
      assert.equal(cleanupResponse.status, 200);
    }
  }

  const finalSession = await fetch(`${origin}/api/live-room/session`);
  assert.equal((await finalSession.json()).session.status, "offline");

  const unauthorizedDisconnect = await fetch(`${origin}/api/live/youtube`, {
    method: "DELETE",
  });
  assert.equal(unauthorizedDisconnect.status, 401);

  const youtubeEvents = await fetch(`${origin}/api/live/youtube/events`);
  assert.equal(youtubeEvents.status, 200);
  const youtubeReader = youtubeEvents.body.getReader();
  try {
    const savedConnectionResponse = await fetch(`${origin}/api/live/youtube`);
    const savedConnection = (await savedConnectionResponse.json()).connection;
    assert.deepEqual(
      (await readSseEvent(youtubeReader)).connection,
      savedConnection,
    );

    const endConnection = await endYouTubeConnection(developerToken);
    assert.equal(endConnection.status, 200);
    const endedConnection = await endConnection.json();
    assert.equal(endedConnection.connection.status, "ended");
    assert.equal(endedConnection.connection.verifiedAt, null);
    assert.equal((await readSseEvent(youtubeReader)).connection.status, "ended");

    const disconnect = await disconnectYouTubeConnection(ownerToken);
    assert.equal(disconnect.status, 200);
    assert.deepEqual(await readSseEvent(youtubeReader), { connection: null });
  } finally {
    await youtubeReader.cancel();
  }

  const disconnected = await fetch(`${origin}/api/live/youtube`);
  assert.deepEqual(await disconnected.json(), { connection: null });
});

test("same-stream reconnect is safe; replacing a stream requires explicitly ending the shopping session", async () => {
  const ownerToken = await loginOwner();
  const request = (url, method, body) =>
    fetch(`${origin}${url}`, {
      method,
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const initialConnection = await saveYouTubeConnection(ownerToken, {
    youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
  });
  assert.equal(initialConnection.status, 200);
  await reportPlayingPreview(ownerToken, "dQw4w9WgXcQ");

  const initialSession = (await (
    await request("/api/live-room/session", "GET")
  ).json()).session;
  const started = await request("/api/live-room/session/start", "POST");
  assert.equal(started.status, 200);
  const startedSession = (await started.json()).session;
  assert.equal(startedSession.status, "live");
  assert.notEqual(startedSession.sessionId, initialSession.sessionId);

  const sameStreamReconnect = await saveYouTubeConnection(ownerToken, {
    youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });
  assert.equal(sameStreamReconnect.status, 200);
  const sessionAfterReconnect = await request("/api/live-room/session", "GET");
  assert.equal(
    (await sessionAfterReconnect.json()).session.sessionId,
    startedSession.sessionId,
  );

  const prematureReplacement = await saveYouTubeConnection(ownerToken, {
    youtubeUrl: "https://www.youtube.com/watch?v=abcDEF_1234",
  });
  assert.equal(prematureReplacement.status, 409);
  assert.match((await prematureReplacement.json()).error, /end the current.*session/i);
  assert.equal(
    (await getYouTubeConnectionSnapshot()).videoId,
    "dQw4w9WgXcQ",
  );

  const ended = await endYouTubeConnection(ownerToken);
  assert.equal(ended.status, 200);
  assert.equal((await ended.json()).connection.status, "ended");
  assert.equal(
    (await (await request("/api/live-room/session", "GET")).json()).session
      .sessionId,
    startedSession.sessionId,
  );

  const disconnectWhileActive = await disconnectYouTubeConnection(ownerToken);
  assert.equal(disconnectWhileActive.status, 409);
  assert.match((await disconnectWhileActive.json()).error, /end the active.*session/i);

  const sessionEventsResponse = await fetch(
    `${origin}/api/live-room/session/events`,
  );
  assert.equal(sessionEventsResponse.status, 200);
  const sessionEventsReader = sessionEventsResponse.body.getReader();
  try {
    const activeEvent = await readSseEvent(sessionEventsReader);
    assert.equal(activeEvent.session.status, "live");
    assert.equal(activeEvent.session.sessionId, startedSession.sessionId);

    const explicitEnd = await request("/api/live-room/session/end", "POST", {
      sessionId: startedSession.sessionId,
    });
    assert.equal(explicitEnd.status, 200);
    const ended = await explicitEnd.json();
    assert.equal(ended.session.status, "offline");

    const endedEvent = await readSseEvent(sessionEventsReader);
    assert.equal(endedEvent.session.status, "offline");
    assert.equal(endedEvent.session.sessionId, startedSession.sessionId);
    assert.equal(endedEvent.session.endedAt, ended.session.endedAt);
  } finally {
    await sessionEventsReader.cancel();
  }

  const replacementAfterEnd = await saveYouTubeConnection(ownerToken, {
  youtubeUrl: "https://www.youtube.com/watch?v=livevideo12",
  });
  assert.equal(replacementAfterEnd.status, 200);
  assert.equal(
    (await replacementAfterEnd.json()).connection.videoId,
  "livevideo12",
  );

  await reportPlayingPreview(ownerToken, "livevideo12");
  const newSession = await request("/api/live-room/session/start", "POST");
  assert.equal(newSession.status, 200);
  const replacementSession = (await newSession.json()).session;
  assert.notEqual(
    replacementSession.sessionId,
    startedSession.sessionId,
  );
  const staleEnd = await request("/api/live-room/session/end", "POST", {
    sessionId: startedSession.sessionId,
  });
  assert.equal(staleEnd.status, 409);
  const staleEndPayload = await staleEnd.json();
  assert.equal(staleEndPayload.changed, false);
  assert.equal(staleEndPayload.session.status, "live");
  assert.equal(
    staleEndPayload.session.sessionId,
    replacementSession.sessionId,
  );
  const endReplacement = await request("/api/live-room/session/end", "POST", {
    sessionId: replacementSession.sessionId,
  });
  assert.equal(endReplacement.status, 200);
  assert.equal((await endReplacement.json()).session.status, "offline");

  const disconnected = await disconnectYouTubeConnection(ownerToken);
  assert.equal(disconnected.status, 200);
});

test("a stale concurrent YouTube submission cannot overwrite the accepted stream", async () => {
  const ownerToken = await loginOwner();
  const initialSnapshot = await getYouTubeConnectionSnapshot();
  assert.equal(initialSnapshot, null);

  const [first, second] = await Promise.all([
    saveYouTubeConnection(
      ownerToken,
      { youtubeUrl: "https://youtu.be/dQw4w9WgXcQ" },
      initialSnapshot,
    ),
    saveYouTubeConnection(
      ownerToken,
      { youtubeUrl: "https://youtu.be/abcDEF_1234" },
      initialSnapshot,
    ),
  ]);
  const responses = await Promise.all([
    first.json().then((payload) => ({ status: first.status, payload })),
    second.json().then((payload) => ({ status: second.status, payload })),
  ]);
  assert.deepEqual(
    responses.map(({ status }) => status).sort(),
    [200, 409],
  );
  const acceptedConnection = responses.find(({ status }) => status === 200)
    .payload.connection;
  const rejected = responses.find(({ status }) => status === 409);
  assert.match(rejected.payload.error, /shared YouTube connection changed/i);
  assert.equal(
    (await getYouTubeConnectionSnapshot()).videoId,
    acceptedConnection.videoId,
  );

  const disconnected = await disconnectYouTubeConnection(ownerToken);
  assert.equal(disconnected.status, 200);
});

test("owner, developer, and customer reads expose the same saved YouTube connection", async () => {
  const ownerToken = await loginOwner();
  const developerToken = await loginDeveloper();
  const saved = await saveYouTubeConnection(ownerToken, {
    youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
  });
  assert.equal(saved.status, 200);

  const [ownerRead, developerRead, customerRead] = await Promise.all([
    fetch(`${origin}/api/live/youtube`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    }),
    fetch(`${origin}/api/live-room/youtube`, {
      headers: { Authorization: `Bearer ${developerToken}` },
    }),
    fetch(`${origin}/api/live/youtube`),
  ]);
  const connections = await Promise.all(
    [ownerRead, developerRead, customerRead].map(async (response) => {
      assert.equal(response.status, 200);
      return (await response.json()).connection;
    }),
  );
  assert.ok(connections.every((connection) => connection.videoId === "dQw4w9WgXcQ"));
  assert.deepEqual(connections[0], connections[1]);
  assert.deepEqual(connections[1], connections[2]);

  const disconnected = await disconnectYouTubeConnection(ownerToken);
  assert.equal(disconnected.status, 200);
});

test("developer operations share comments, W claims, announcements, settings, and audit attribution", async () => {
  const ownerToken = await loginOwner();
  const developerToken = await loginDeveloper();
  const customerResponse = await registerCustomer("@AmaStyle");
  const customerCookie = customerResponse.headers.get("set-cookie");
  const registeredCustomer = await customerResponse.json();
  const connectionResponse = await saveYouTubeConnection(ownerToken, {
    videoId: "dQw4w9WgXcQ",
  });
  assert.equal(connectionResponse.status, 200);
  await reportPlayingPreview(ownerToken, "dQw4w9WgXcQ");
  assert.equal((await updateSession(ownerToken, "start")).status, 200);

  const operationsEventResponse = await fetch(
    `${origin}/api/live-room/operations/events`,
  );
  assert.equal(operationsEventResponse.status, 200);
  const operationsReader = operationsEventResponse.body.getReader();
  await readSseEvent(operationsReader);

  const claimRequestId = randomUUID();
  const claimResponse = await fetch(`${origin}/api/live-room/messages`, {
    method: "POST",
    headers: {
      Cookie: customerCookie.split(";")[0],
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message: "W", requestId: claimRequestId }),
  });
  assert.equal(claimResponse.status, 201);
  const claimPayload = await claimResponse.json();
  assert.equal(claimPayload.message.authorName, "@AmaStyle");
  assert.equal(claimPayload.message.customerId, registeredCustomer.customer.id);
  assert.equal(claimPayload.message.actorRole, "customer");
  assert.equal(claimPayload.claim.status, "new");
  assert.equal(claimPayload.claim.size, "");
  assert.equal(claimPayload.claim.colour, "");
  const claimRetry = await fetch(`${origin}/api/live-room/messages`, {
    method: "POST",
    headers: {
      Cookie: customerCookie.split(";")[0],
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message: "W", requestId: claimRequestId }),
  });
  assert.equal(claimRetry.status, 201);
  assert.equal((await claimRetry.json()).message.id, claimPayload.message.id);
  const missingRequestId = await fetch(`${origin}/api/live-room/messages`, {
    method: "POST",
    headers: {
      Cookie: customerCookie.split(";")[0],
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message: "A comment without an idempotency key." }),
  });
  assert.equal(missingRequestId.status, 400);
  assert.equal(typeof (await readSseEvent(operationsReader)).updatedAt, "string");

  const exactCommentText =
    "  MY NAME | Hello bro | Premium Collections | I love this live | Jackson123 | My name is Daavi!  ";
  const secondComment = await fetch(`${origin}/api/live-room/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${developerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message: exactCommentText }),
  });
  assert.equal(secondComment.status, 201);
  const secondCommentPayload = await secondComment.json();
  assert.equal(secondCommentPayload.message.message, exactCommentText);
  assert.equal(typeof (await readSseEvent(operationsReader)).updatedAt, "string");
  const synchronizedCommentSnapshot = await (
    await fetch(`${origin}/api/live-room/operations`, {
      headers: { Cookie: customerCookie.split(";")[0] },
    })
  ).json();
  assert.equal(
    synchronizedCommentSnapshot.messages.find(
      (message) => message.id === secondCommentPayload.message.id,
    )?.message,
    exactCommentText,
  );

  await new Promise((resolveDelay) => setTimeout(resolveDelay, 810));
  const liveLike = await fetch(`${origin}/api/live-room/reactions`, {
    method: "POST",
    headers: {
      Cookie: customerCookie.split(";")[0],
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ emoji: "❤️" }),
  });
  assert.equal(liveLike.status, 201);
  assert.equal((await liveLike.json()).reaction.emoji, "❤️");
  assert.equal(typeof (await readSseEvent(operationsReader)).updatedAt, "string");

  const clientId = randomUUID();
  const presenceRequest = () =>
    fetch(`${origin}/api/live-room/viewer/heartbeat`, {
      method: "POST",
      headers: {
        Cookie: customerCookie.split(";")[0],
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sessionId: claimPayload.message.sessionId,
        clientId,
      }),
    });
  const joined = await presenceRequest();
  assert.equal(joined.status, 200);
  assert.equal((await joined.json()).changed, true);
  assert.equal(typeof (await readSseEvent(operationsReader)).updatedAt, "string");

  const joinedSnapshotResponse = await fetch(
    `${origin}/api/live-room/operations`,
  );
  const joinedSnapshot = await joinedSnapshotResponse.json();
  assert.equal(joinedSnapshot.viewerCount, 1);
  assert.equal(joinedSnapshot.viewers[0].displayName, "@AmaStyle");
  assert.equal("customerId" in joinedSnapshot.viewers[0], false);
  const dashboardSnapshotResponse = await fetch(
    `${origin}/api/live-room/operations`,
    { headers: { Authorization: `Bearer ${developerToken}` } },
  );
  const dashboardSnapshot = await dashboardSnapshotResponse.json();
  assert.equal(
    dashboardSnapshot.viewers[0].customerId,
    registeredCustomer.customer.id,
  );
  const firstJoinedAt = joinedSnapshot.viewers[0].joinedAt;

  const heartbeat = await presenceRequest();
  assert.equal(heartbeat.status, 200);
  assert.equal((await heartbeat.json()).changed, false);
  const heartbeatSnapshot = await (
    await fetch(`${origin}/api/live-room/operations`)
  ).json();
  assert.equal(heartbeatSnapshot.viewers[0].joinedAt, firstJoinedAt);

  const leave = await fetch(`${origin}/api/live-room/viewer/leave`, {
    method: "POST",
    headers: {
      Cookie: customerCookie.split(";")[0],
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ sessionId: claimPayload.message.sessionId, clientId }),
  });
  assert.equal(leave.status, 204);
  assert.equal(typeof (await readSseEvent(operationsReader)).updatedAt, "string");
  const rejoined = await presenceRequest();
  assert.equal(rejoined.status, 200);
  assert.equal((await rejoined.json()).changed, true);
  assert.equal(typeof (await readSseEvent(operationsReader)).updatedAt, "string");
  const rejoinedSnapshot = await (
    await fetch(`${origin}/api/live-room/operations`)
  ).json();
  assert.notEqual(rejoinedSnapshot.viewers[0].joinedAt, firstJoinedAt);
  assert.equal(rejoinedSnapshot.reactions.at(-1).authorName, "@AmaStyle");

  await operationsReader.cancel();

  const firstPageResponse = await fetch(
    `${origin}/api/live-room/messages?sessionId=${claimPayload.message.sessionId}&limit=1`,
  );
  assert.equal(firstPageResponse.status, 200);
  const firstPage = await firstPageResponse.json();
  assert.equal(firstPage.messages.length, 1);
  assert.equal(firstPage.hasMore, true);
  assert.equal(firstPage.messages[0].customerId, undefined);
  const olderPageResponse = await fetch(
    `${origin}/api/live-room/messages?sessionId=${claimPayload.message.sessionId}&limit=1&beforeCreatedAt=${encodeURIComponent(firstPage.messages[0].createdAt)}&beforeId=${firstPage.messages[0].id}`,
  );
  assert.equal(olderPageResponse.status, 200);
  const olderPage = await olderPageResponse.json();
  assert.equal(olderPage.messages.length, 1);
  assert.equal(olderPage.hasMore, false);
  assert.notEqual(olderPage.messages[0].id, firstPage.messages[0].id);

  const unauthenticatedOperations = await fetch(
    `${origin}/api/live-room/operations`,
  );
  const publicSnapshot = await unauthenticatedOperations.json();
  assert.equal(publicSnapshot.messages.length, 2);
  assert.equal(publicSnapshot.likeCount, 0);
  assert.ok(publicSnapshot.messages.every((message) => message.customerId === undefined));
  assert.deepEqual(publicSnapshot.claims, []);

  const unauthenticatedClaimUpdate = await fetch(
    `${origin}/api/live-room/claims/${claimPayload.claim.id}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "labelled",
        garmentLabel: "Blue dress",
        notes: "",
      }),
    },
  );
  assert.equal(unauthenticatedClaimUpdate.status, 401);

  const invalidClaimUpdate = await fetch(
    `${origin}/api/live-room/claims/${claimPayload.claim.id}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        status: "labelled",
        garmentLabel: "Blue dress",
        size: "X".repeat(41),
        colour: "Blue",
        notes: "Hold for customer",
      }),
    },
  );
  assert.equal(invalidClaimUpdate.status, 400);

  const claimUpdate = await fetch(
    `${origin}/api/live-room/claims/${claimPayload.claim.id}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        status: "labelled",
        garmentLabel: "Blue dress",
        size: "M",
        colour: "Blue",
        notes: "Hold for customer",
      }),
    },
  );
  assert.equal(claimUpdate.status, 200);
  const updatedClaim = (await claimUpdate.json()).claim;
  assert.equal(updatedClaim.status, "labelled");
  assert.equal(updatedClaim.updatedBy, "developer");
  assert.equal(updatedClaim.size, "M");
  assert.equal(updatedClaim.colour, "Blue");

  const legacyClaimUpdate = await fetch(
    `${origin}/api/live-room/claims/${claimPayload.claim.id}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        status: "completed",
        garmentLabel: "Blue dress",
        notes: "Ready for pickup",
      }),
    },
  );
  assert.equal(legacyClaimUpdate.status, 200);
  const legacyUpdatedClaim = (await legacyClaimUpdate.json()).claim;
  assert.equal(legacyUpdatedClaim.size, "M");
  assert.equal(legacyUpdatedClaim.colour, "Blue");

  const announcementResponse = await fetch(
    `${origin}/api/live-room/announcements`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        kind: "general",
        title: "Shipping update",
        message: "Orders are dispatched from Accra.",
        isActive: true,
        isPinned: true,
        overlayEnabled: true,
        overlayPosition: "bottom-center",
      }),
    },
  );
  assert.equal(announcementResponse.status, 200);
  const announcement = (await announcementResponse.json()).announcement;
  assert.equal(announcement.createdBy, "developer");
  assert.equal(announcement.isPinned, true);
  assert.equal(announcement.overlayEnabled, true);
  assert.equal(announcement.overlayPosition, "bottom-center");

  const unpinAnnouncement = await fetch(
    `${origin}/api/live-room/announcements`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        id: announcement.id,
        kind: announcement.kind,
        title: announcement.title,
        message: announcement.message,
        isActive: announcement.isActive,
        isPinned: false,
        overlayEnabled: announcement.overlayEnabled,
        overlayPosition: announcement.overlayPosition,
      }),
    },
  );
  assert.equal(unpinAnnouncement.status, 200);
  assert.equal((await unpinAnnouncement.json()).announcement.isPinned, false);
  const repinAnnouncement = await fetch(
    `${origin}/api/live-room/announcements`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...announcement,
        isPinned: true,
      }),
    },
  );
  assert.equal(repinAnnouncement.status, 200);
  assert.equal((await repinAnnouncement.json()).announcement.isPinned, true);

  const unauthorizedOverlay = await fetch(`${origin}/api/live-room/overlays`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(unauthorizedOverlay.status, 401);

  const invalidOverlay = await fetch(`${origin}/api/live-room/overlays`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ownerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      sessionId: claimPayload.message.sessionId,
      title: "",
      message: "This position is invalid.",
      position: "left",
      isActive: true,
      isPinned: true,
    }),
  });
  assert.equal(invalidOverlay.status, 400);

  const createOverlay = await fetch(`${origin}/api/live-room/overlays`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ownerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      sessionId: claimPayload.message.sessionId,
      title: "New arrivals",
      message: "Tap the heart to claim a look.",
      position: "top-center",
      isActive: true,
      isPinned: true,
      expiresAt: null,
    }),
  });
  assert.equal(createOverlay.status, 200);
  const createdOverlay = (await createOverlay.json()).overlay;
  assert.equal(createdOverlay.createdByRole, "business-owner");
  assert.equal(createdOverlay.isPinned, true);

  const updateOverlay = await fetch(`${origin}/api/live-room/overlays`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${developerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      id: createdOverlay.id,
      sessionId: claimPayload.message.sessionId,
      title: createdOverlay.title,
      message: "Tap the heart to claim today's look.",
      position: "bottom-center",
      isActive: true,
      isPinned: true,
      expiresAt: null,
    }),
  });
  assert.equal(updateOverlay.status, 200);
  assert.equal((await updateOverlay.json()).overlay.updatedByRole, "developer");

  const settingsResponse = await fetch(`${origin}/api/live-room/settings`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${developerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      mobileMoneyNumber: "024 000 0000",
      mobileMoneyAccountName: "Daavi",
      whatsAppNumber: "024 111 1111",
      deliveryInformation: "Delivery fees depend on location.",
      shoppingInstructions: "Send W during the live.",
      paymentInstructions: "Send the payment reference on WhatsApp.",
    }),
  });
  assert.equal(settingsResponse.status, 200);
  assert.equal(
    (await settingsResponse.json()).businessSettings.updatedBy,
    "developer",
  );

  const customerSnapshotResponse = await fetch(
    `${origin}/api/live-room/operations`,
  );
  const customerSnapshot = await customerSnapshotResponse.json();
  assert.equal(customerSnapshot.announcements[0].title, "Shipping update");
  assert.equal(customerSnapshot.announcements[0].overlayPosition, "bottom-center");
  assert.equal(customerSnapshot.businessSettings.mobileMoneyAccountName, "Daavi");
  assert.equal(
    customerSnapshot.businessSettings.paymentInstructions,
    "Send the payment reference on WhatsApp.",
  );
  assert.equal(customerSnapshot.sessionOverlays.length, 1);
  assert.equal(customerSnapshot.sessionOverlays[0].position, "bottom-center");
  assert.equal("createdByIdentity" in customerSnapshot.sessionOverlays[0], false);
  assert.equal((await updateSession(developerToken, "end")).status, 200);

  const ownerSnapshotResponse = await fetch(
    `${origin}/api/live-room/operations`,
    { headers: { Authorization: `Bearer ${ownerToken}` } },
  );
  const ownerSnapshot = await ownerSnapshotResponse.json();
  assert.deepEqual(ownerSnapshot.auditLogs, []);
  assert.ok(ownerSnapshot.sessionHistory.length > 0);

  const developerSnapshotResponse = await fetch(
    `${origin}/api/live-room/operations`,
    { headers: { Authorization: `Bearer ${developerToken}` } },
  );
  const developerSnapshot = await developerSnapshotResponse.json();
  assert.equal(developerSnapshot.claims[0].updatedBy, "developer");
  assert.equal(
    developerSnapshot.claims[0].customerId,
    registeredCustomer.customer.id,
  );
  assert.ok(
    developerSnapshot.auditLogs.some(
      (entry) =>
        entry.actorRole === "developer" &&
        entry.actorIdentity === "websterdeveloper" &&
        entry.action === "live-claim.updated",
    ),
  );
  assert.equal(
    developerSnapshot.sessionHistory.length,
    ownerSnapshot.sessionHistory.length,
  );
  assert.ok(developerSnapshot.sessionHistory.length > 0);
  assert.equal(developerSnapshot.sessionOverlays[0].createdByIdentity, "demo-owner");
  assert.equal(
    developerSnapshot.sessionOverlays[0].updatedByIdentity,
    "websterdeveloper",
  );
  assert.ok(
    developerSnapshot.auditLogs.some(
      (entry) =>
        entry.action === "live-session.ended" &&
        entry.actorRole === "developer" &&
        entry.actorIdentity === "websterdeveloper",
    ),
  );

  const ownerDashboardHealth = await fetch(
    `${origin}/api/dev-admin/system/health`,
    { headers: { Authorization: `Bearer ${ownerToken}` } },
  );
  assert.equal(ownerDashboardHealth.status, 401);

  const endedSnapshotResponse = await fetch(
    `${origin}/api/live-room/operations`,
    { headers: { Authorization: `Bearer ${developerToken}` } },
  );
  const endedSnapshot = await endedSnapshotResponse.json();
  assert.equal(endedSnapshot.sessionOverlays.length, 1);
  assert.equal(endedSnapshot.sessionOverlays[0].isActive, false);
  assert.equal(endedSnapshot.sessionOverlays[0].isPinned, false);
  assert.equal(endedSnapshot.announcements[0].id, announcement.id);
});

test("owner and developer announcement changes reach all operation streams", async () => {
  const ownerToken = await loginOwner();
  const developerToken = await loginDeveloper();
  const readers = [];
  const createdAnnouncementIds = [];
  let sessionStarted = false;

  try {
    const connectionResponse = await saveYouTubeConnection(ownerToken, {
      videoId: "dQw4w9WgXcQ",
    });
    assert.equal(connectionResponse.status, 200);
    await reportPlayingPreview(ownerToken, "dQw4w9WgXcQ");
    const startResponse = await updateSession(ownerToken, "start");
    assert.equal(startResponse.status, 200);
    sessionStarted = true;

    for (const token of [null, ownerToken, developerToken]) {
      const response = await fetch(
        `${origin}/api/live-room/operations/events`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        },
      );
      assert.equal(response.status, 200);
      const reader = response.body.getReader();
      readers.push(reader);
      assert.equal(typeof (await readSseEvent(reader)).updatedAt, "string");
    }

    async function waitForAllOperationUpdates() {
      const events = await Promise.all(readers.map(readSseEvent));
      assert.ok(events.every((event) => typeof event.updatedAt === "string"));
    }

    async function saveAnnouncement(token, announcement) {
      const response = await fetch(`${origin}/api/live-room/announcements`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(announcement),
      });
      assert.equal(response.status, 200);
      return (await response.json()).announcement;
    }

    async function readSnapshot(token = null) {
      const response = await fetch(`${origin}/api/live-room/operations`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      assert.equal(response.status, 200);
      return response.json();
    }

    async function assertAnnouncementShared(id, expectedMessage, isPinned) {
      const snapshots = await Promise.all([
        readSnapshot(),
        readSnapshot(ownerToken),
        readSnapshot(developerToken),
      ]);
      for (const snapshot of snapshots) {
        const announcement = snapshot.announcements.find((item) => item.id === id);
        assert.ok(announcement);
        assert.equal(announcement.message, expectedMessage);
        assert.equal(announcement.isPinned, isPinned);
      }
      if (!isPinned) {
        assert.ok(
          snapshots[0].announcements.every(
            (announcement) => announcement.id !== id || !announcement.isPinned,
          ),
        );
      }
    }

    const ownerAnnouncement = await saveAnnouncement(ownerToken, {
      kind: "general",
      title: "Owner sync test",
      message: "Owner announcement is pinned.",
      isActive: true,
      isPinned: true,
      overlayEnabled: false,
      overlayPosition: "top-center",
    });
    createdAnnouncementIds.push(ownerAnnouncement.id);
    await waitForAllOperationUpdates();
    await assertAnnouncementShared(
      ownerAnnouncement.id,
      "Owner announcement is pinned.",
      true,
    );

    const developerAnnouncement = await saveAnnouncement(developerToken, {
      kind: "general",
      title: "Developer sync test",
      message: "Developer announcement is pinned.",
      isActive: true,
      isPinned: true,
      overlayEnabled: false,
      overlayPosition: "top-center",
    });
    createdAnnouncementIds.push(developerAnnouncement.id);
    await waitForAllOperationUpdates();
    await assertAnnouncementShared(
      developerAnnouncement.id,
      "Developer announcement is pinned.",
      true,
    );

    await saveAnnouncement(ownerToken, {
      ...ownerAnnouncement,
      message: "Owner announcement was edited.",
    });
    await waitForAllOperationUpdates();
    await assertAnnouncementShared(
      ownerAnnouncement.id,
      "Owner announcement was edited.",
      true,
    );

    await saveAnnouncement(developerToken, {
      ...developerAnnouncement,
      message: "Developer announcement was edited.",
    });
    await waitForAllOperationUpdates();
    await assertAnnouncementShared(
      developerAnnouncement.id,
      "Developer announcement was edited.",
      true,
    );

    await saveAnnouncement(ownerToken, {
      ...ownerAnnouncement,
      message: "Owner announcement was edited.",
      isPinned: false,
    });
    await waitForAllOperationUpdates();
    await assertAnnouncementShared(
      ownerAnnouncement.id,
      "Owner announcement was edited.",
      false,
    );

    await saveAnnouncement(developerToken, {
      ...developerAnnouncement,
      message: "Developer announcement was edited.",
      isPinned: false,
    });
    await waitForAllOperationUpdates();
    await assertAnnouncementShared(
      developerAnnouncement.id,
      "Developer announcement was edited.",
      false,
    );

    const unauthorized = await fetch(
      `${origin}/api/live-room/announcements`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    assert.equal(unauthorized.status, 401);

    for (const id of createdAnnouncementIds) {
      const deleteResponse = await fetch(
        `${origin}/api/live-room/announcements/${id}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${developerToken}` },
        },
      );
      assert.equal(deleteResponse.status, 200);
      await waitForAllOperationUpdates();
    }
    const finalSnapshot = await readSnapshot();
    assert.ok(
      finalSnapshot.announcements.every(
        (announcement) => !createdAnnouncementIds.includes(announcement.id),
      ),
    );
    createdAnnouncementIds.length = 0;
  } finally {
    await Promise.all(readers.map((reader) => reader.cancel()));
    for (const id of createdAnnouncementIds) {
      const response = await fetch(
        `${origin}/api/live-room/announcements/${id}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${developerToken}` },
        },
      );
      assert.equal(response.status, 200);
    }
    if (sessionStarted) {
      const endResponse = await updateSession(ownerToken, "end");
      assert.equal(endResponse.status, 200);
    }
  }
});

test("owner moderation and pinned text are session-scoped and enforced by the server", async () => {
  const ownerToken = await loginOwner();
  const developerToken = await loginDeveloper();
  const customerResponse = await registerCustomer("@AmaStyle");
  const customerCookie = customerResponse.headers.get("set-cookie").split(";")[0];
  const { customer } = await customerResponse.json();
  const connectionResponse = await saveYouTubeConnection(ownerToken, {
    videoId: "dQw4w9WgXcQ",
  });
  assert.equal(connectionResponse.status, 200);
  await reportPlayingPreview(ownerToken, "dQw4w9WgXcQ");
  assert.equal((await updateSession(ownerToken, "start")).status, 200);

  const comment = await fetch(`${origin}/api/live-room/messages`, {
    method: "POST",
    headers: {
      Cookie: customerCookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: "Hello from this session.",
      requestId: randomUUID(),
    }),
  });
  assert.equal(comment.status, 201);

  const unauthorizedModeration = await fetch(
    `${origin}/api/live-room/customer-moderation`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerId: customer.id,
        customerName: customer.tiktokName,
        action: "block",
        enabled: true,
      }),
    },
  );
  assert.equal(unauthorizedModeration.status, 401);

  const blockResponse = await fetch(
    `${origin}/api/live-room/customer-moderation`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        customerId: customer.id,
        customerName: customer.tiktokName,
        action: "block",
        enabled: true,
      }),
    },
  );
  assert.equal(blockResponse.status, 200);
  const moderation = (await blockResponse.json()).moderation;
  assert.equal(moderation.isBlocked, true);
  assert.equal(moderation.customerId, customer.id);

  const blockedSnapshotResponse = await fetch(
    `${origin}/api/live-room/operations`,
    { headers: { Cookie: customerCookie } },
  );
  const blockedSnapshot = await blockedSnapshotResponse.json();
  assert.deepEqual(blockedSnapshot.viewerModeration, {
    isMuted: false,
    isBlocked: true,
  });
  assert.equal("customerId" in blockedSnapshot.viewerModeration, false);
  assert.deepEqual(blockedSnapshot.customerModeration, []);
  assert.deepEqual(blockedSnapshot.messages, []);
  assert.deepEqual(blockedSnapshot.sessionOverlays, []);
  assert.equal(blockedSnapshot.session.videoId, null);
  assert.equal(blockedSnapshot.businessSettings.mobileMoneyNumber, "");

  const blockedSession = await fetch(`${origin}/api/live-room/session`, {
    headers: { Cookie: customerCookie },
  });
  assert.equal(blockedSession.status, 403);
  assert.equal((await blockedSession.json()).code, "LIVE_CUSTOMER_BLOCKED");

  const blockedSessionEvents = await fetch(
    `${origin}/api/live-room/session/events`,
    { headers: { Cookie: customerCookie } },
  );
  assert.equal(blockedSessionEvents.status, 403);

  const blockedYouTubeConnection = await fetch(`${origin}/api/live/youtube`, {
    headers: { Cookie: customerCookie },
  });
  assert.equal(blockedYouTubeConnection.status, 403);
  assert.equal(
    (await blockedYouTubeConnection.json()).code,
    "LIVE_CUSTOMER_BLOCKED",
  );

  const blockedYouTubeEvents = await fetch(
    `${origin}/api/live/youtube/events`,
    { headers: { Cookie: customerCookie } },
  );
  assert.equal(blockedYouTubeEvents.status, 403);

  const blockedHistory = await fetch(
    `${origin}/api/live-room/messages?sessionId=${blockedSnapshot.session.sessionId}`,
    { headers: { Cookie: customerCookie } },
  );
  assert.equal(blockedHistory.status, 403);
  assert.equal((await blockedHistory.json()).code, "LIVE_CUSTOMER_BLOCKED");

  const blockedComment = await fetch(`${origin}/api/live-room/messages`, {
    method: "POST",
    headers: {
      Cookie: customerCookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message: "This should be blocked." }),
  });
  assert.equal(blockedComment.status, 403);
  assert.equal((await blockedComment.json()).code, "LIVE_CUSTOMER_BLOCKED");

  const blockedReaction = await fetch(`${origin}/api/live-room/reactions`, {
    method: "POST",
    headers: {
      Cookie: customerCookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ emoji: "👏" }),
  });
  assert.equal(blockedReaction.status, 403);

  for (const [action, enabled, muteDurationMinutes] of [
    ["block", false, null],
    ["mute", true, 5],
  ]) {
    const updateResponse = await fetch(
      `${origin}/api/live-room/customer-moderation`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          customerId: customer.id,
          customerName: customer.tiktokName,
          action,
          enabled,
          muteDurationMinutes,
        }),
      },
    );
    assert.equal(updateResponse.status, 200);
    if (action === "mute") {
      const { moderation: updatedModeration } = await updateResponse.json();
      assert.equal(updatedModeration.isMuted, true);
      assert.ok(Date.parse(updatedModeration.mutedUntil) > Date.now());
    }
  }
  const mutedReaction = await fetch(`${origin}/api/live-room/reactions`, {
    method: "POST",
    headers: {
      Cookie: customerCookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ emoji: "👏" }),
  });
  assert.equal(mutedReaction.status, 403);
  assert.equal((await mutedReaction.json()).code, "LIVE_CUSTOMER_MUTED");

  const pinResponse = await fetch(`${origin}/api/live-room/pinned-text`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ownerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: "Invalid position should be rejected.",
      position: "middle",
    }),
  });
  assert.equal(pinResponse.status, 400);

  const savedPinResponse = await fetch(`${origin}/api/live-room/pinned-text`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ownerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: "New stock is ready.",
      position: "center-left",
      textSize: 28,
    }),
  });
  assert.equal(savedPinResponse.status, 200);
  assert.deepEqual(
    await savedPinResponse.json().then(({ overlay }) => ({
      message: overlay.message,
      position: overlay.position,
      textSize: overlay.textSize,
    })),
    { message: "New stock is ready.", position: "center-left", textSize: 28 },
  );

  const adminSnapshotResponse = await fetch(
    `${origin}/api/live-room/operations`,
    { headers: { Authorization: `Bearer ${developerToken}` } },
  );
  const adminSnapshot = await adminSnapshotResponse.json();
  assert.equal(adminSnapshot.customerModeration[0].customerId, customer.id);
  assert.equal(adminSnapshot.sessionOverlays.length, 1);
  assert.equal(adminSnapshot.sessionOverlays[0].message, "New stock is ready.");
  assert.equal(adminSnapshot.sessionOverlays[0].position, "center-left");
  assert.equal(adminSnapshot.sessionOverlays[0].textSize, 28);

  const clearPinResponse = await fetch(`${origin}/api/live-room/pinned-text`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ownerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message: null }),
  });
  assert.equal(clearPinResponse.status, 200);
  assert.equal((await clearPinResponse.json()).overlay, null);
  assert.equal((await updateSession(ownerToken, "end")).status, 200);
});

test("dashboard logout requires a valid session and writes an audit record", async () => {
  const unauthenticated = await fetch(`${origin}/api/dashboard/logout`, {
    method: "POST",
  });
  assert.equal(unauthenticated.status, 401);
  const invalidSession = await fetch(`${origin}/api/dashboard/logout`, {
    method: "POST",
    headers: { Authorization: "Bearer invalid" },
  });
  assert.equal(invalidSession.status, 401);

  const ownerToken = await loginOwner();
  const logoutResponse = await fetch(`${origin}/api/dashboard/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(logoutResponse.status, 204);

  const sessionResponse = await fetch(`${origin}/api/dev-auth/session`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(sessionResponse.status, 401);
  const protectedResponse = await fetch(`${origin}/api/live-room/operations`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(protectedResponse.status, 401);
  const repeatedLogout = await fetch(`${origin}/api/dashboard/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(repeatedLogout.status, 401);

  const developerToken = await loginDeveloper();
  const snapshotResponse = await fetch(`${origin}/api/live-room/operations`, {
    headers: { Authorization: `Bearer ${developerToken}` },
  });
  const snapshot = await snapshotResponse.json();
  const logoutEvents = snapshot.auditLogs.filter(
    (event) =>
      event.action === "auth.logout" &&
      event.actorRole === "business-owner" &&
      event.actorIdentity === "demo-owner",
  );
  assert.equal(logoutEvents.length, 1);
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

function createSupabaseFetchStub(rows, requests = []) {
  return async (input, init) => {
    const url = new URL(input);
    requests.push({ method: init.method, resource: url.pathname });
    assert.equal(
      init.headers.Authorization,
      `Bearer ${init.headers.apikey}`,
    );
    if (init.method === "POST") {
      const body = JSON.parse(init.body);
      const row = {
        id: randomUUID(),
        tiktok_name: body.tiktok_name,
        registered_at: new Date().toISOString(),
        last_seen_at: body.last_seen_at,
        device_token_hash: body.device_token_hash,
        metadata: body.metadata,
      };
      rows.push(row);
      return jsonResponse([row]);
    }

    const idFilter = url.searchParams.get("id");
    const credentialFilter = url.searchParams.get("device_token_hash");
    const matchingRows = rows.filter(
      (row) =>
        (!idFilter || idFilter === `eq.${row.id}`) &&
        (!credentialFilter ||
          credentialFilter === `eq.${row.device_token_hash}`),
    );

    if (init.method === "GET") {
      return jsonResponse(matchingRows);
    }
    if (init.method === "PATCH") {
      const body = JSON.parse(init.body);
      for (const row of matchingRows) {
        Object.assign(row, body);
      }
      return jsonResponse(matchingRows);
    }
    return new Response(null, { status: 405 });
  };
}

function jsonResponse(value) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

async function registerCustomer(tiktokName) {
  return fetch(`${origin}/api/customer/identity`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tiktokName }),
  });
}

async function loginOwner() {
  if (!ownerTokenPromise) {
    ownerTokenPromise = (async () => {
      const response = await fetch(`${origin}/api/dev-auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: environment.DEV_AUTH_USERNAME,
          password: ownerPassword,
        }),
      });
      assert.equal(response.status, 200);
      return (await response.json()).token;
    })();
  }
  return ownerTokenPromise;
}

async function loginDeveloper() {
  if (!developerTokenPromise) {
    developerTokenPromise = (async () => {
      const response = await fetch(`${origin}/api/dev-admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: environment.DEV_ADMIN_USERNAME,
          password: testPassword,
        }),
      });
      assert.equal(response.status, 200);
      return (await response.json()).token;
    })();
  }
  return developerTokenPromise;
}

async function updateSession(token, action, body) {
  let requestBody = body;
  if (action === "end" && requestBody === undefined) {
    const currentResponse = await fetch(`${origin}/api/live-room/session`);
    const currentSession = (await currentResponse.json()).session;
    requestBody = { sessionId: currentSession.sessionId };
  }
  return fetch(`${origin}/api/live-room/session/${action}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(requestBody === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(requestBody === undefined ? {} : { body: JSON.stringify(requestBody) }),
  });
}

async function reportPlayerReadiness(token, videoId, status, playerInstanceId, sequence) {
  const [connectionResponse, sessionResponse] = await Promise.all([
    fetch(`${origin}/api/live/youtube`),
    fetch(`${origin}/api/live-room/session`),
  ]);
  const { connection } = await connectionResponse.json();
  const { session } = await sessionResponse.json();
  return fetch(`${origin}/api/live/youtube/player-readiness`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      videoId,
      connectionGeneration: connection?.connectionGeneration ?? 1,
      readinessEpoch: session.readinessEpoch,
      status,
      playerInstanceId,
      sequence,
    }),
  });
}

async function reportPlayingPreview(token, videoId) {
  const playerInstanceId = randomUUID();
  for (const [sequence, status] of [
    [1, "checking"],
    [2, "ready"],
    [3, "playing"],
  ]) {
    const response = await reportPlayerReadiness(
      token,
      videoId,
      status,
      playerInstanceId,
      sequence,
    );
    assert.equal(response.status, 200);
  }
  return playerInstanceId;
}

function getCredential(setCookieHeader) {
  return setCookieHeader
    .split(";")[0]
    .slice("daavis_live_customer_device=".length);
}

async function readSseEvent(reader) {
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      throw new Error("The shared session event stream closed unexpectedly.");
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
