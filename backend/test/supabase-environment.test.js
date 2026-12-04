import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/server.js";
import { assertSafeSupabaseProjectReference } from "../src/supabaseEnvironment.js";

const stagingProjectRef = "abcdefghijklmnopqrst";

function stagingEnvironment(overrides = {}) {
  return {
    NODE_ENV: "staging",
    SUPABASE_EXPECTED_PROJECT_REF: stagingProjectRef,
    SUPABASE_URL: `https://${stagingProjectRef}.supabase.co`,
    SUPABASE_SERVICE_ROLE_KEY: "staging-only-test-key",
    ...overrides,
  };
}

function productionEnvironment(overrides = {}) {
  return {
    NODE_ENV: "production",
    SUPABASE_EXPECTED_PROJECT_REF: stagingProjectRef,
    SUPABASE_URL: `https://${stagingProjectRef}.supabase.co`,
    SUPABASE_SERVICE_ROLE_KEY: "production-only-test-key",
    ...overrides,
  };
}

test("staging requires a complete Supabase target and approved project reference", () => {
  assert.throws(
    () => assertSafeSupabaseProjectReference({ NODE_ENV: "staging" }),
    /requires both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/i,
  );
  assert.throws(
    () =>
      assertSafeSupabaseProjectReference(
        stagingEnvironment({ SUPABASE_EXPECTED_PROJECT_REF: "" }),
      ),
    /SUPABASE_EXPECTED_PROJECT_REF/i,
  );
  assert.throws(
    () =>
      assertSafeSupabaseProjectReference({
        ...stagingEnvironment(),
        SUPABASE_URL: undefined,
      }),
    /requires both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/i,
  );
});

test("production Supabase connections require the configured project reference", () => {
  assert.doesNotThrow(() =>
    assertSafeSupabaseProjectReference(productionEnvironment()),
  );
  assert.throws(
    () =>
      assertSafeSupabaseProjectReference(
        productionEnvironment({ SUPABASE_EXPECTED_PROJECT_REF: "" }),
      ),
    /SUPABASE_EXPECTED_PROJECT_REF/i,
  );
  assert.throws(
    () =>
      assertSafeSupabaseProjectReference(
        productionEnvironment({
          SUPABASE_URL: "https://zyxwvutsrqponmlkjihg.supabase.co",
        }),
      ),
    /does not match SUPABASE_EXPECTED_PROJECT_REF/i,
  );
});

test("staging and remote development URLs must match the expected Supabase project", () => {
  assert.doesNotThrow(() =>
    assertSafeSupabaseProjectReference(stagingEnvironment()),
  );
  assert.throws(
    () =>
      assertSafeSupabaseProjectReference(
        stagingEnvironment({
          SUPABASE_URL: "https://zyxwvutsrqponmlkjihg.supabase.co",
        }),
      ),
    /does not match SUPABASE_EXPECTED_PROJECT_REF/i,
  );
  assert.throws(
    () =>
      assertSafeSupabaseProjectReference(
        stagingEnvironment({
          SUPABASE_URL: `http://${stagingProjectRef}.supabase.co`,
        }),
      ),
    /does not match SUPABASE_EXPECTED_PROJECT_REF/i,
  );
  assert.throws(
    () =>
      assertSafeSupabaseProjectReference({
        NODE_ENV: "development",
        SUPABASE_URL: `https://${stagingProjectRef}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: "dev-key",
      }),
    /SUPABASE_EXPECTED_PROJECT_REF/i,
  );
});

test("createApp refuses an unconfigured staging target before initializing stores", () => {
  assert.throws(
    () => createApp({ env: { NODE_ENV: "staging" } }),
    /requires both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/i,
  );
});
