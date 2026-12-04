import assert from "node:assert/strict";
import test from "node:test";
import { createYouTubeLiveVerifier } from "../src/youtubeLiveVerifier.js";

test("an absent API key leaves YouTube status unverified without a request", async () => {
  let fetchCalled = false;
  const verify = createYouTubeLiveVerifier({
    apiKey: " ",
    fetchImpl: async () => {
      fetchCalled = true;
    },
  });

  assert.deepEqual(await verify("abcdefghijk"), {
    status: "unavailable",
    reason: "not-configured",
  });
  assert.equal(fetchCalled, false);
});

test("YouTube live status is accepted only for an active broadcast", async () => {
  let requestedUrl;
  let requestedOptions;
  const verify = createYouTubeLiveVerifier({
    apiKey: "test-key",
    fetchImpl: async (url, options) => {
      requestedUrl = new URL(url);
      requestedOptions = options;
      return {
        ok: true,
        json: async () => ({
          items: [
            {
              snippet: { liveBroadcastContent: "live" },
              liveStreamingDetails: { actualStartTime: "2026-12-01T10:00:00Z" },
            },
          ],
        }),
      };
    },
  });

  assert.deepEqual(await verify("abcdefghijk"), { status: "live" });
  assert.equal(
    requestedUrl.searchParams.get("part"),
    "snippet,liveStreamingDetails,status",
  );
  assert.equal(requestedUrl.searchParams.get("id"), "abcdefghijk");
  assert.equal(requestedUrl.searchParams.get("key"), "test-key");
  assert.equal(requestedOptions.headers.Accept, "application/json");
  assert.ok(requestedOptions.signal);
});

test("YouTube verifier reports unavailable videos and disabled embedding", async (t) => {
  const cases = [
    {
      name: "missing video",
      payload: { items: [] },
      expected: { status: "unavailable", reason: "video-unavailable" },
    },
    {
      name: "embedding disabled",
      payload: {
        items: [
          {
            snippet: { liveBroadcastContent: "live" },
            status: { embeddable: false },
          },
        ],
      },
      expected: { status: "unavailable", reason: "not-embeddable" },
    },
  ];

  for (const { name, payload, expected } of cases) {
    await t.test(name, async () => {
      const verify = createYouTubeLiveVerifier({
        apiKey: "test-key",
        fetchImpl: async (url) => {
          assert.equal(
            new URL(url).searchParams.get("part"),
            "snippet,liveStreamingDetails,status",
          );
          return { ok: true, json: async () => payload };
        },
      });
      assert.deepEqual(await verify("abcdefghijk"), expected);
    });
  }
});

test("upcoming, ended, and inaccessible broadcasts have distinct statuses", async (t) => {
  const cases = [
    {
      name: "upcoming broadcast",
      item: { snippet: { liveBroadcastContent: "upcoming" } },
      expected: { status: "upcoming" },
    },
    {
      name: "ended broadcast",
      item: {
        snippet: { liveBroadcastContent: "none" },
        liveStreamingDetails: { actualEndTime: "2026-12-01T10:30:00Z" },
      },
      expected: { status: "ended" },
    },
    {
      name: "ordinary non-live video",
      item: { snippet: { liveBroadcastContent: "none" } },
      expected: { status: "not_live" },
    },
    {
      name: "inaccessible video",
      item: null,
      expected: { status: "unavailable", reason: "video-unavailable" },
    },
  ];

  for (const { name, item, expected } of cases) {
    await t.test(name, async () => {
      const verify = createYouTubeLiveVerifier({
        apiKey: "test-key",
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({ items: item ? [item] : [] }),
        }),
      });

      assert.deepEqual(await verify("abcdefghijk"), expected);
    });
  }
});

test("provider and network errors remain unavailable", async (t) => {
  const cases = [
    {
      name: "provider rejects the request",
      fetchImpl: async () => ({
        ok: false,
        status: 403,
        json: async () => ({ error: { errors: [{ reason: "forbidden" }] } }),
      }),
      expected: { status: "unavailable", reason: "provider-rejected" },
    },
    {
      name: "API quota is exhausted",
      fetchImpl: async () => ({
        ok: false,
        status: 403,
        json: async () => ({
          error: { errors: [{ reason: "quotaExceeded" }] },
        }),
      }),
      expected: { status: "unavailable", reason: "quota-exceeded" },
    },
    {
      name: "API key is invalid",
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        json: async () => ({
          error: { errors: [{ reason: "keyInvalid" }] },
        }),
      }),
      expected: { status: "unavailable", reason: "invalid-api-key" },
    },
    {
      name: "YouTube Data API is not enabled",
      fetchImpl: async () => ({
        ok: false,
        status: 403,
        json: async () => ({
          error: { errors: [{ reason: "accessNotConfigured" }] },
        }),
      }),
      expected: { status: "unavailable", reason: "api-not-enabled" },
    },
    {
      name: "network request fails",
      fetchImpl: async () => {
        throw new TypeError("fetch failed");
      },
      expected: { status: "unavailable", reason: "network" },
    },
  ];

  for (const { name, fetchImpl, expected } of cases) {
    await t.test(name, async () => {
      const verify = createYouTubeLiveVerifier({
        apiKey: "test-key",
        fetchImpl,
      });

      assert.deepEqual(await verify("abcdefghijk"), expected);
    });
  }
});
