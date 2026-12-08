import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { normalizeUserFacingError } from "../../src/shared/userFacingError.js";

test("normalizes common HTTP, network, and authentication failures", () => {
  assert.equal(
    normalizeUserFacingError(new Error("Request failed with status 401")),
    "Your session has expired. Please sign in again.",
  );
  assert.equal(
    normalizeUserFacingError(new Error("Request failed with status 403")),
    "You are not permitted to complete that action.",
  );
  assert.equal(
    normalizeUserFacingError(new Error("Request failed with status 404")),
    "That information is no longer available. Refresh and try again.",
  );
  assert.equal(
    normalizeUserFacingError(
      { message: "The session changed. Refresh and try again.", status: 409 },
    ),
    "The session changed. Refresh and try again.",
  );
  assert.equal(
    normalizeUserFacingError(new Error("Request failed with status 429")),
    "Please wait a moment before trying again.",
  );
  assert.equal(
    normalizeUserFacingError(new Error("Request failed with status 400")),
    "Please check your information and try again.",
  );
  assert.equal(
    normalizeUserFacingError(new Error("Request failed (HTTP 503)")),
    "Something went wrong. Please try again shortly.",
  );
  assert.equal(
    normalizeUserFacingError(new TypeError("Failed to fetch")),
    "Connection lost. Please check your internet and try again.",
  );
  assert.equal(
    normalizeUserFacingError(new Error("Invalid username or password")),
    "The login details are incorrect. Please try again.",
  );
});

test("does not expose database, Supabase, paths, or parser details", () => {
  for (const error of [
    new Error("PostgreSQL SQLSTATE 42703 at C:\\app\\server.js"),
    new Error("The RPC returned invalid JSON"),
    new Error("Request failed with status 500"),
    new Error("duplicate key value violates unique constraint live_messages_pkey"),
    new Error("The request failed: https://internal-api.example/api/session"),
  ]) {
    assert.equal(
      normalizeUserFacingError(error),
      "Something went wrong. Please try again shortly.",
    );
  }
});

test("preserves safe actionable application messages and supports a fallback", () => {
  const actionable =
    "The shared YouTube connection changed in another dashboard. Refresh it and try again.";
  assert.equal(normalizeUserFacingError(new Error(actionable)), actionable);
  assert.equal(
    normalizeUserFacingError({}, "The announcement could not be saved."),
    "The announcement could not be saved.",
  );
});

test("Owner loading and Developer diagnostics retain bounded clean UI contracts", async () => {
  const ownerLogin = await readFile(
    new URL(
      "../../src/features/business/BusinessOwnerLoginPage.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(ownerLogin, /submissionInFlight\.current/);
  assert.match(ownerLogin, /Preparing your live studio/);
  assert.match(ownerLogin, /LoaderCircle/);
  assert.match(ownerLogin, /loadingDeadline\s*= Date\.now\(\)\s*\+\s*5_000/);
  assert.match(ownerLogin, /finally \{[\s\S]*submissionInFlight\.current\s*= false/);

  const readiness = await readFile(
    new URL(
      "../../src/features/live/youtubePlayerReadiness.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(readiness, /normalizeUserFacingError/);
  assert.match(readiness, /readApiError\(payload, response\.status\)/);

  const developerDashboard = await readFile(
    new URL(
      "../../src/features/developer/DeveloperDashboard.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.doesNotMatch(developerDashboard, /requestError instanceof Error\s*\?\s*requestError\.message/);
  assert.doesNotMatch(developerDashboard, /disconnectError instanceof Error\s*\?\s*disconnectError\.message/);

  const databaseWorkspace = await readFile(
    new URL(
      "../../src/features/developer/DatabaseControlCentreWorkspace.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(databaseWorkspace, /normalizeUserFacingError/);
});
