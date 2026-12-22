import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { waitForYouTubeBroadcastLive } from "../../src/features/live/youtubeBroadcastActivation.js";

const videoId = "abcdefghijk";

function verification(status, resolvedVideoId = videoId) {
  return {
    connection: { videoId: resolvedVideoId },
    verification: { status, reason: null },
  };
}

test("YouTube activation polls transient pre-live states for the expected video", async () => {
  const states = ["upcoming", "not_live", "live"];
  const delays = [];
  let now = 0;
  const result = await waitForYouTubeBroadcastLive(
    async () => verification(states.shift()),
    videoId,
    {
      timeoutMs: 20_000,
      retryIntervalMs: 5_000,
      now: () => now,
      sleep: async (delay) => {
        delays.push(delay);
        now += delay;
      },
    },
  );

  assert.equal(result.verification.status, "live");
  assert.deepEqual(delays, [5_000, 5_000]);
});

test("YouTube activation returns the last pending result at its deadline", async () => {
  let now = 0;
  let verifications = 0;
  const result = await waitForYouTubeBroadcastLive(
    async () => {
      verifications += 1;
      return verification("not_live");
    },
    videoId,
    {
      timeoutMs: 11_000,
      retryIntervalMs: 5_000,
      now: () => now,
      sleep: async (delay) => {
        now += delay;
      },
    },
  );

  assert.equal(result.verification.status, "not_live");
  assert.equal(verifications, 4);
});

test("terminal YouTube verification states do not get retried", async () => {
  for (const status of ["ended", "unavailable"]) {
    let verifications = 0;
    const result = await waitForYouTubeBroadcastLive(
      async () => {
        verifications += 1;
        return verification(status);
      },
      videoId,
      {
        sleep: async () => {
          throw new Error("A terminal state must not be retried.");
        },
      },
    );

    assert.equal(result.verification.status, status);
    assert.equal(verifications, 1);
  }
});

test("transient YouTube verification outages are retried", async () => {
  const states = [
    { status: "unavailable", reason: "network" },
    { status: "live", reason: null },
  ];
  let now = 0;
  const result = await waitForYouTubeBroadcastLive(
    async () => {
      const state = states.shift();
      return {
        connection: { videoId },
        verification: state,
      };
    },
    videoId,
    {
      timeoutMs: 10_000,
      retryIntervalMs: 5_000,
      now: () => now,
      sleep: async (delay) => {
        now += delay;
      },
    },
  );

  assert.equal(result.verification.status, "live");
});

test("permanent YouTube verification errors are not retried", async () => {
  let verifications = 0;
  const result = await waitForYouTubeBroadcastLive(
    async () => {
      verifications += 1;
      return {
        connection: { videoId },
        verification: { status: "unavailable", reason: "quota-exceeded" },
      };
    },
    videoId,
    {
      sleep: async () => {
        throw new Error("A permanent error must not be retried.");
      },
    },
  );

  assert.equal(result.verification.reason, "quota-exceeded");
  assert.equal(verifications, 1);
});

test("YouTube activation rejects a verification for a different broadcast", async () => {
  await assert.rejects(
    waitForYouTubeBroadcastLive(
      async () => verification("live", "zyxwvutsrqp"),
      videoId,
    ),
    /did not match the broadcast being published/,
  );
});

test("Owner activation waits for provider LIVE before opening the app session", async () => {
  const studio = await readFile(
    new URL(
      "../../src/features/business/dashboard/LiveStudioWorkspace.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const publisher = await readFile(
    new URL(
      "../../src/features/live/nativeLiveBroadcast.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const activationStart = studio.indexOf("waitForYouTubeBroadcastLive(");
  const liveGuard = studio.indexOf(
    'if (updated.verification.status !== "live")',
    activationStart,
  );
  const appSessionStart = studio.indexOf("await liveSession.startSession(token);");
  const cleanup = studio.indexOf("await stopAndEndNativeLiveBroadcast(");
  const nativePublish = publisher.indexOf("await nativePublisher.startPublishing(");
  const providerTransition = publisher.indexOf(
    'body: JSON.stringify({ broadcastId, status: "live" })',
  );
  const stopPublisher = publisher.indexOf(
    "await nativePublisher.stopPublishing({ broadcastId });",
  );
  const endBroadcast = publisher.indexOf(
    "/api/youtube/live/broadcast/end",
    stopPublisher,
  );

  assert.ok(activationStart >= 0);
  assert.ok(liveGuard > activationStart);
  assert.ok(appSessionStart > activationStart);
  assert.ok(appSessionStart > liveGuard);
  assert.ok(cleanup > appSessionStart);
  assert.ok(nativePublish >= 0 && providerTransition > nativePublish);
  assert.ok(stopPublisher >= 0 && endBroadcast > stopPublisher);
  assert.match(studio, /return verifyConnection\(token\)/);
  assert.match(studio, /broadcast\.videoId,\s*\);/);
  assert.match(publisher, /return \{ attemptId, broadcastId, videoId: created\.videoId \}/);
  assert.match(publisher, /"X-Premium-Collections-Attempt-ID": attemptId/);
  assert.match(publisher, /await nativePublisher\.stopPublishing\(\{ broadcastId \}\);/);
  assert.match(publisher, /\/api\/youtube\/live\/broadcast\/end/);
});
