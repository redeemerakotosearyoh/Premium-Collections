import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { createApp, startServer } from "../src/server.js";
import { LiveRoomStore } from "../src/liveRoomStore.js";
import { SharedLiveOperationsStore } from "../src/sharedLiveOperationsStore.js";

const temporaryDirectory = await mkdtemp(
  join(tmpdir(), "daavis-live-concurrent-entry-"),
);
const liveRoomStore = new LiveRoomStore(join(temporaryDirectory, "live-room.json"));
const operationsStore = new SharedLiveOperationsStore({
  filePath: join(temporaryDirectory, "operations.json"),
});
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
  sharedLiveOperationsStore: operationsStore,
  startPushDeliveryWorker: false,
});
const server = startServer({
  env: { NODE_ENV: "test", LOCAL_ONLY: "1", PORT: "0" },
  app,
});
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;

test("35 concurrent viewers can read entry status within the bounded timeout", async () => {
  const startedAt = Date.now();
  const requests = Array.from({ length: 35 }, async () => {
    const responses = await Promise.all([
      fetch(`${origin}/api/live-room/session`, {
        signal: AbortSignal.timeout(5_000),
      }),
      fetch(`${origin}/api/live/youtube`, {
        signal: AbortSignal.timeout(5_000),
      }),
      fetch(`${origin}/api/live-room/operations`, {
        signal: AbortSignal.timeout(5_000),
      }),
    ]);
    return responses.every((response) => response.status === 200);
  });

  const results = await Promise.all(requests);
  const elapsedMs = Date.now() - startedAt;

  assert.equal(results.filter(Boolean).length, 35);
  assert.ok(
    elapsedMs < 5_000,
    `35-viewer entry test took ${elapsedMs}ms`,
  );
});

test("repeated entry status reads remain successful", async () => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await fetch(`${origin}/api/live-room/session`, {
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, 200);
  }
});

test.after(async () => {
  await app.locals.shutdown();
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await rm(temporaryDirectory, { recursive: true, force: true });
});
