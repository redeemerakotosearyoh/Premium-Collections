import assert from "node:assert/strict";
import test from "node:test";
import {
  assertIntegrationBackendReachable,
} from "./build-android-test.mjs";
import { normalizeTestOrigin } from "./androidTestOrigin.mjs";

test("test app origin must be explicit, HTTPS, and non-production", () => {
  assert.equal(
    normalizeTestOrigin("https://integration.example.test/"),
    "https://integration.example.test",
  );
  assert.throws(() => normalizeTestOrigin(""), /Set ANDROID_TEST_APP_ORIGIN/);
  assert.throws(
    () => normalizeTestOrigin("https://premium-collections.onrender.com"),
    /dedicated, non-production HTTPS origin/,
  );
  assert.throws(
    () => normalizeTestOrigin("http://integration.example.test"),
    /dedicated, non-production HTTPS origin/,
  );
  assert.throws(
    () => normalizeTestOrigin("https://integration.example.test/path"),
    /dedicated, non-production HTTPS origin/,
  );
  assert.throws(
    () => normalizeTestOrigin("https://user:password@integration.example.test"),
    /dedicated, non-production HTTPS origin/,
  );
  assert.throws(
    () => normalizeTestOrigin("https://localhost"),
    /dedicated, non-production HTTPS origin/,
  );
  assert.throws(
    () => normalizeTestOrigin("https://127.0.0.2"),
    /dedicated, non-production HTTPS origin/,
  );
  assert.throws(
    () => normalizeTestOrigin("https://premium-collections.onrender.com./"),
    /dedicated, non-production HTTPS origin/,
  );
});

test("test origin must serve the backend liveness endpoint without redirecting", async () => {
  await assertIntegrationBackendReachable(
    "https://integration.example.test",
    async (url, options) => {
      assert.equal(url, "https://integration.example.test/api/health/live");
      assert.equal(options.redirect, "manual");
      return new Response(JSON.stringify({ status: "alive" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  );

  await assert.rejects(
    assertIntegrationBackendReachable(
      "https://integration.example.test",
      async () =>
        new Response(JSON.stringify({ status: "alive" }), {
          status: 302,
          headers: { Location: "https://premium-collections.onrender.com/" },
        }),
    ),
    /health check failed/,
  );
  await assert.rejects(
    assertIntegrationBackendReachable(
      "https://integration.example.test",
      async () =>
        new Response(JSON.stringify({ status: "not_ready" }), { status: 200 }),
    ),
    /did not return the integration backend liveness response/,
  );
});
