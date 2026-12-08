import assert from "node:assert/strict";
import test from "node:test";
import { renameWithRetry } from "../src/fileStoreUtils.js";

test("renameWithRetry retries transient Windows file locks", async () => {
  let attempts = 0;
  await renameWithRetry("temporary", "destination", async () => {
    attempts += 1;
    if (attempts < 3) {
      throw Object.assign(new Error("File is temporarily locked."), {
        code: attempts === 1 ? "EPERM" : "EBUSY",
      });
    }
  });

  assert.equal(attempts, 3);
});

test("renameWithRetry surfaces non-retryable failures immediately", async () => {
  const failure = Object.assign(new Error("Source file is missing."), {
    code: "ENOENT",
  });
  let attempts = 0;

  await assert.rejects(
    renameWithRetry("temporary", "destination", async () => {
      attempts += 1;
      throw failure;
    }),
    (error) => error === failure,
  );
  assert.equal(attempts, 1);
});
