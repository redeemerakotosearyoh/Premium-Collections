import assert from "node:assert/strict";
import test from "node:test";
import bcrypt from "bcryptjs";
import {
  migrateOwnerPasswordEnvironment,
  rotateSessionSecretEnvironment,
  resetOwnerPasswordEnvironment,
  resolveBusinessOwnerPasswordHash,
} from "../scripts/setup-local-secrets.js";

test("legacy Owner password migration hashes the existing password and removes plaintext", async () => {
  const legacyPassword = "existing-owner-password";
  const updatedEnvironment = await migrateOwnerPasswordEnvironment(
    `DEV_AUTH_USERNAME=owner\nDEV_AUTH_PASSWORD=${legacyPassword}\nOTHER_SETTING=preserve\n`,
  );
  const passwordHash = updatedEnvironment.match(
    /^DEV_AUTH_PASSWORD_HASH=(.+)$/m,
  )?.[1];

  assert.equal(typeof passwordHash, "string");
  assert.equal(await bcrypt.compare(legacyPassword, passwordHash), true);
  assert.match(updatedEnvironment, /DEV_AUTH_PASSWORD_HASH=\$2[aby]\$12\$/);
  assert.match(updatedEnvironment, /OTHER_SETTING=preserve/);
  assert.doesNotMatch(updatedEnvironment, /DEV_AUTH_PASSWORD=/);
  assert.doesNotMatch(updatedEnvironment, new RegExp(legacyPassword));
});

test("Owner password reset updates only its hash and preserves other settings", async () => {
  const oldHash = await bcrypt.hash("previous-owner-password", 12);
  const newPassword = "new-owner-password-123";
  const originalEnvironment = [
    `DEV_AUTH_PASSWORD_HASH=${oldHash}`,
    "DEV_AUTH_PASSWORD=legacy-plaintext",
    "DEV_ADMIN_PASSWORD_HASH=developer-hash-preserved",
    "DEV_SESSION_SECRET=session-secret-preserved",
    "OTHER_SETTING=preserve",
    "",
  ].join("\n");

  const updatedEnvironment = await resetOwnerPasswordEnvironment(
    originalEnvironment,
    newPassword,
  );
  const ownerHash = updatedEnvironment.match(
    /^DEV_AUTH_PASSWORD_HASH=(.+)$/m,
  )?.[1];

  assert.equal(typeof ownerHash, "string");
  assert.notEqual(ownerHash, oldHash);
  assert.equal(await bcrypt.compare(newPassword, ownerHash), true);
  assert.match(updatedEnvironment, /DEV_ADMIN_PASSWORD_HASH=developer-hash-preserved/);
  assert.match(updatedEnvironment, /DEV_SESSION_SECRET=session-secret-preserved/);
  assert.match(updatedEnvironment, /OTHER_SETTING=preserve/);
  assert.doesNotMatch(updatedEnvironment, /^DEV_AUTH_PASSWORD=/m);
  assert.doesNotMatch(updatedEnvironment, new RegExp(newPassword));
});

test("Owner password reset rejects passwords outside the configured length limits", async () => {
  await assert.rejects(
    resetOwnerPasswordEnvironment("OTHER_SETTING=preserve\n", "too-short"),
    /at least 12 characters/,
  );
  await assert.rejects(
    resetOwnerPasswordEnvironment("OTHER_SETTING=preserve\n", "x".repeat(73)),
    /72 UTF-8 bytes/,
  );
});

test("session-secret rotation replaces only the signing secret", () => {
  const oldSecret = "old-session-secret-value-at-least-32-characters";
  const originalEnvironment = [
    `DEV_SESSION_SECRET=${oldSecret}`,
    "DEV_AUTH_PASSWORD_HASH=owner-hash-preserved",
    "DEV_ADMIN_PASSWORD_HASH=developer-hash-preserved",
    "PUSH_STORAGE_ENCRYPTION_KEY=push-key-preserved",
    "OTHER_SETTING=preserve",
    "",
  ].join("\n");

  const updatedEnvironment =
    rotateSessionSecretEnvironment(originalEnvironment);
  const newSecret = updatedEnvironment.match(
    /^DEV_SESSION_SECRET=(.+)$/m,
  )?.[1];

  assert.equal(typeof newSecret, "string");
  assert.notEqual(newSecret, oldSecret);
  assert.ok(Buffer.from(newSecret, "base64url").length >= 32);
  assert.match(updatedEnvironment, /DEV_AUTH_PASSWORD_HASH=owner-hash-preserved/);
  assert.match(updatedEnvironment, /DEV_ADMIN_PASSWORD_HASH=developer-hash-preserved/);
  assert.match(updatedEnvironment, /PUSH_STORAGE_ENCRYPTION_KEY=push-key-preserved/);
  assert.match(updatedEnvironment, /OTHER_SETTING=preserve/);
});

test("Owner setup preserves a valid existing hash and requires a strong new password", async () => {
  const existingHash = await bcrypt.hash("existing-owner-password", 12);
  assert.equal(
    await resolveBusinessOwnerPasswordHash(
      { DEV_AUTH_PASSWORD_HASH: existingHash },
      "different-password",
    ),
    existingHash,
  );

  await assert.rejects(
    resolveBusinessOwnerPasswordHash(
      { DEV_AUTH_PASSWORD: "replace-with-demo-password" },
      "short",
    ),
    /valid Owner password/,
  );
  await assert.rejects(
    resolveBusinessOwnerPasswordHash(
      { DEV_AUTH_PASSWORD: "x".repeat(73) },
    ),
    /72-byte limit/,
  );
});
