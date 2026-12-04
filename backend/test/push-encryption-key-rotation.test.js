import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PushSubscriptionCipher } from "../src/pushSubscriptionCipher.js";
import {
  reencryptLocalStore,
} from "../scripts/rotate-push-encryption-key.js";
import {
  reencryptSupabaseSubscriptions,
} from "../scripts/rotate-push-encryption-key.js";

test("the transition cipher decrypts with the previous key and encrypts with the new key", () => {
  const previousKey = randomBytes(32).toString("base64");
  const currentKey = randomBytes(32).toString("base64");
  const previousCipher = new PushSubscriptionCipher(previousKey);
  const transitionCipher = new PushSubscriptionCipher(
    currentKey,
    previousKey,
  );
  const currentCipher = new PushSubscriptionCipher(currentKey);
  const value = { marker: "preserved" };
  const encryptedWithPrevious = previousCipher.encrypt(value);

  assert.deepEqual(transitionCipher.decrypt(encryptedWithPrevious), value);
  const encryptedWithCurrent = transitionCipher.encrypt(value);
  assert.deepEqual(currentCipher.decrypt(encryptedWithCurrent), value);
  assert.throws(
    () => previousCipher.decrypt(encryptedWithCurrent),
    /could not be decrypted/,
  );
});

test("local encrypted push state is re-encrypted without changing its contents", async () => {
  const directory = await mkdtemp(join(tmpdir(), "daavis-push-rotation-"));
  const filePath = join(directory, "push-subscriptions.enc");
  const previousKey = randomBytes(32).toString("base64");
  const currentKey = randomBytes(32).toString("base64");
  const previousCipher = new PushSubscriptionCipher(previousKey);
  const transitionCipher = new PushSubscriptionCipher(
    currentKey,
    previousKey,
  );
  const currentCipher = new PushSubscriptionCipher(currentKey);
  const state = {
    subscriptions: [{ endpoint: "encrypted-subscription-placeholder" }],
    notifiedSessionIds: ["session-marker"],
    notificationRuns: [],
    notificationDeliveries: [],
    expiredEndpointHashes: [],
  };

  try {
    await writeFile(filePath, previousCipher.encrypt(state), {
      encoding: "utf8",
    });
    assert.equal(
      await reencryptLocalStore(
        filePath,
        transitionCipher,
        currentCipher,
      ),
      1,
    );
    const encryptedState = await readFile(filePath, "utf8");
    assert.deepEqual(currentCipher.decrypt(encryptedState), state);
    assert.throws(
      () => previousCipher.decrypt(encryptedState),
      /could not be decrypted/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Supabase subscription ciphertexts are re-encrypted and validated", async () => {
  const previousKey = randomBytes(32).toString("base64");
  const currentKey = randomBytes(32).toString("base64");
  const previousCipher = new PushSubscriptionCipher(previousKey);
  const transitionCipher = new PushSubscriptionCipher(
    currentKey,
    previousKey,
  );
  const currentCipher = new PushSubscriptionCipher(currentKey);
  const rows = new Map(
    [createSubscription("first"), createSubscription("second")].map(
      (subscription) => {
        const id = randomUUID();
        const endpointSha256 = hashEndpoint(subscription.endpoint);
        return [
          id,
          {
            id,
            endpoint_sha256: endpointSha256,
            encrypted_subscription: previousCipher.encrypt(subscription),
          },
        ];
      },
    ),
  );
  const client = {
    async request(method, resource, { query = {}, body } = {}) {
      assert.equal(resource, "push_subscriptions");
      if (method === "GET") {
        const offset = Number(query.offset);
        const limit = Number(query.limit);
        return [...rows.values()].slice(offset, offset + limit);
      }
      if (method === "PATCH") {
        const id = query.id.slice("eq.".length);
        const row = rows.get(id);
        if (!row) {
          return [];
        }
        row.encrypted_subscription = body.encrypted_subscription;
        return [{ id }];
      }
      throw new Error(`Unexpected request method: ${method}`);
    },
  };

  assert.equal(
    await reencryptSupabaseSubscriptions(
      client,
      transitionCipher,
      currentCipher,
    ),
    2,
  );
  for (const row of rows.values()) {
    const subscription = currentCipher.decrypt(row.encrypted_subscription);
    assert.equal(hashEndpoint(subscription.endpoint), row.endpoint_sha256);
    assert.throws(
      () => previousCipher.decrypt(row.encrypted_subscription),
      /could not be decrypted/,
    );
  }
});

function createSubscription(id) {
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${id}-subscription-token`,
    expirationTime: null,
    keys: {
      p256dh: randomBytes(65).toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
  };
}

function hashEndpoint(endpoint) {
  return createHash("sha256").update(endpoint).digest("hex");
}
