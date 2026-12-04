import assert from "node:assert/strict";
import test from "node:test";
import {
  getSupabaseProjectReference,
  isSupabaseKeyForRole,
  isSupabaseProjectUrl,
  replaceEnvironmentValues,
} from "../scripts/setup-supabase-config.js";

function legacyKey(role) {
  const payload = Buffer.from(JSON.stringify({ role }), "utf8").toString(
    "base64url",
  );
  return `header.${payload}.signature`;
}

test("Supabase project URLs require the HTTPS project host", () => {
  assert.equal(
    isSupabaseProjectUrl("https://abcdefghijklmnopqrst.supabase.co"),
    true,
  );
  assert.equal(isSupabaseProjectUrl("http://project-ref.supabase.co"), false);
  assert.equal(isSupabaseProjectUrl("https://example.com"), false);
  assert.equal(isSupabaseProjectUrl("https://project-ref.supabase.co/path"), false);
  assert.equal(
    getSupabaseProjectReference("https://ABCDEFGHIJKLMNOPQRST.supabase.co"),
    "abcdefghijklmnopqrst",
  );
  assert.equal(
    getSupabaseProjectReference("https://project-ref.supabase.co"),
    null,
  );
});

test("Supabase keys accept current prefixes and legacy role-specific JWTs", () => {
  assert.equal(isSupabaseKeyForRole("sb_publishable_example", "anon"), true);
  assert.equal(isSupabaseKeyForRole("sb_secret_example", "service_role"), true);
  assert.equal(isSupabaseKeyForRole(legacyKey("anon"), "anon"), true);
  assert.equal(isSupabaseKeyForRole(legacyKey("service_role"), "service_role"), true);
  assert.equal(isSupabaseKeyForRole(legacyKey("anon"), "service_role"), false);
  assert.equal(isSupabaseKeyForRole("sb_secret_example", "anon"), false);
});

test("environment updates replace only selected keys and preserve unrelated values", () => {
  const updated = replaceEnvironmentValues(
    "NODE_ENV=development\r\nSUPABASE_URL=https://old.supabase.co\r\nSUPABASE_URL=https://duplicate.supabase.co\r\n",
    {
      SUPABASE_URL: "https://new.supabase.co",
      SUPABASE_EXPECTED_PROJECT_REF: "abcdefghijklmnopqrst",
      SUPABASE_PUBLISHABLE_KEY: "publishable",
    },
  );

  assert.match(updated, /NODE_ENV=development/);
  assert.match(updated, /SUPABASE_URL=https:\/\/new\.supabase\.co/);
  assert.match(
    updated,
    /SUPABASE_EXPECTED_PROJECT_REF=abcdefghijklmnopqrst/,
  );
  assert.match(updated, /SUPABASE_PUBLISHABLE_KEY=publishable/);
  assert.doesNotMatch(updated, /old\.supabase\.co|duplicate\.supabase\.co/);
});
