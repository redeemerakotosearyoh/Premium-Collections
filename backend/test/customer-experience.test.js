import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import bcrypt from "bcryptjs";
import { CustomerIdentityStore } from "../src/customerIdentityStore.js";
import { LiveRoomStore } from "../src/liveRoomStore.js";
import { SharedLiveOperationsStore } from "../src/sharedLiveOperationsStore.js";

const require = createRequire(import.meta.url);
const webPush = require("web-push");
const temporaryDirectory = await mkdtemp(
  join(tmpdir(), "daavis-live-customer-test-"),
);
const testPassword = randomBytes(32).toString("base64url");
const vapidKeys = webPush.generateVAPIDKeys();
const environment = {
  NODE_ENV: "development",
  DEV_AUTH_USERNAME: "demo-owner",
  DEV_AUTH_PASSWORD: randomBytes(32).toString("base64url"),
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
const identityStore = new CustomerIdentityStore({
  supabaseUrl: "https://project.example.invalid",
  serviceRoleKey: "test-server-only-key",
  fetchImpl: createSupabaseFetchStub(databaseRows),
});
const liveRoomStore = new LiveRoomStore(environment.LIVE_ROOM_CONFIG_FILE);
const sharedLiveOperationsStore = new SharedLiveOperationsStore({
  filePath: environment.LIVE_OPERATIONS_FILE,
});
const { createApp } = await import("../src/server.js");
const server = createApp({
  env: environment,
  liveRoomStore,
  customerIdentityStore: identityStore,
  sharedLiveOperationsStore,
}).listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;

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

test("shared session start and end are authenticated, realtime, and independent of the video URL", async () => {
  const ownerToken = await loginOwner();
  const developerToken = await loginDeveloper();

  const initialSession = await fetch(`${origin}/api/live-room/session`);
  assert.equal((await initialSession.json()).session.status, "offline");

  const unauthorizedStart = await fetch(
    `${origin}/api/live-room/session/start`,
    { method: "POST" },
  );
  assert.equal(unauthorizedStart.status, 401);

  const missingVideoStart = await updateSession(ownerToken, "start");
  assert.equal(missingVideoStart.status, 409);

  const connectionResponse = await fetch(`${origin}/api/live-room/youtube`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${ownerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ videoId: "dQw4w9WgXcQ" }),
  });
  assert.equal(connectionResponse.status, 200);
  const connected = await connectionResponse.json();
  assert.equal(connected.connection.videoId, "dQw4w9WgXcQ");
  assert.equal(connected.connection.status, "live");
  assert.ok(Number.isFinite(Date.parse(connected.connection.verifiedAt)));

  const eventsResponse = await fetch(
    `${origin}/api/live-room/session/events`,
  );
  assert.equal(eventsResponse.status, 200);
  const reader = eventsResponse.body.getReader();
  try {
    const initialEvent = await readSseEvent(reader);
    assert.equal(initialEvent.session.status, "offline");

    const startResponse = await updateSession(ownerToken, "start");
    assert.equal(startResponse.status, 200);
    const started = await startResponse.json();
    assert.equal(started.changed, true);
    assert.equal(started.session.status, "live");
    assert.equal(started.session.updatedBy, "business-owner");
    assert.equal(started.session.videoId, "dQw4w9WgXcQ");
    assert.match(
      started.session.sessionId,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    assert.equal(started.notifications.status, "attempted");
    assert.equal(started.notifications.subscribed, 0);
    assert.equal((await readSseEvent(reader)).session.sessionId, started.session.sessionId);

    const duplicateStart = await updateSession(ownerToken, "start");
    assert.equal((await duplicateStart.json()).changed, false);

    const endResponse = await updateSession(developerToken, "end");
    assert.equal(endResponse.status, 200);
    const ended = await endResponse.json();
    assert.equal(ended.changed, true);
    assert.equal(ended.session.status, "offline");
    assert.equal(ended.session.updatedBy, "developer");
    assert.equal((await readSseEvent(reader)).session.status, "offline");
  } finally {
    await reader.cancel();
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
    assert.deepEqual((await readSseEvent(youtubeReader)).connection, connected.connection);

    const endConnection = await fetch(`${origin}/api/live/youtube`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "ended" }),
    });
    assert.equal(endConnection.status, 200);
    const endedConnection = await endConnection.json();
    assert.equal(endedConnection.connection.status, "ended");
    assert.equal((await readSseEvent(youtubeReader)).connection.status, "ended");

    const disconnect = await fetch(`${origin}/api/live/youtube`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(disconnect.status, 200);
    assert.deepEqual(await readSseEvent(youtubeReader), { connection: null });
  } finally {
    await youtubeReader.cancel();
  }

  const disconnected = await fetch(`${origin}/api/live/youtube`);
  assert.deepEqual(await disconnected.json(), { connection: null });
});

test("developer operations share comments, W claims, announcements, settings, and audit attribution", async () => {
  const ownerToken = await loginOwner();
  const developerToken = await loginDeveloper();
  const customerResponse = await registerCustomer("@AmaStyle");
  const customerCookie = customerResponse.headers.get("set-cookie");
  const registeredCustomer = await customerResponse.json();
  const connectionResponse = await fetch(`${origin}/api/live-room/youtube`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${ownerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ videoId: "dQw4w9WgXcQ" }),
  });
  assert.equal(connectionResponse.status, 200);
  assert.equal((await updateSession(ownerToken, "start")).status, 200);

  const claimResponse = await fetch(`${origin}/api/live-room/messages`, {
    method: "POST",
    headers: {
      Cookie: customerCookie.split(";")[0],
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message: "W" }),
  });
  assert.equal(claimResponse.status, 201);
  const claimPayload = await claimResponse.json();
  assert.equal(claimPayload.message.authorName, "@AmaStyle");
  assert.equal(claimPayload.message.customerId, registeredCustomer.customer.id);
  assert.equal(claimPayload.message.actorRole, "customer");
  assert.equal(claimPayload.claim.status, "new");

  const secondComment = await fetch(`${origin}/api/live-room/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${developerToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message: "We are sharing the same live room." }),
  });
  assert.equal(secondComment.status, 201);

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
        notes: "Hold for customer",
      }),
    },
  );
  assert.equal(claimUpdate.status, 200);
  const updatedClaim = (await claimUpdate.json()).claim;
  assert.equal(updatedClaim.status, "labelled");
  assert.equal(updatedClaim.updatedBy, "developer");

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
  assert.equal(developerSnapshot.sessionHistory.length, 2);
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

  assert.equal((await updateSession(developerToken, "end")).status, 200);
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

function createSupabaseFetchStub(rows) {
  return async (input, init) => {
    const url = new URL(input);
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
  const response = await fetch(`${origin}/api/dev-auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: environment.DEV_AUTH_USERNAME,
      password: environment.DEV_AUTH_PASSWORD,
    }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).token;
}

async function loginDeveloper() {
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
}

async function updateSession(token, action) {
  return fetch(`${origin}/api/live-room/session/${action}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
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
