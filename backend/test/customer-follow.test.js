import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import bcrypt from "bcryptjs";
import { CustomerIdentityStore } from "../src/customerIdentityStore.js";
import { createApp } from "../src/server.js";

const followedCustomers = new Set();
const customerRows = [];
const followRpcRequests = [];
let failNextFollowRead = false;

const serviceRoleKey = "test-only-service-role-key";
const customerIdentityStore = new CustomerIdentityStore({
  supabaseUrl: "https://abcdefghijklmnopqrst.supabase.co",
  serviceRoleKey,
  fetchImpl: async (input, init) => {
    const url = new URL(input);
    assert.equal(init.headers.Authorization, `Bearer ${serviceRoleKey}`);
    const body = init.body ? JSON.parse(init.body) : null;

    if (url.pathname.endsWith("/rpc/get_daavi_follow_state")) {
      followRpcRequests.push({
        method: init.method,
        customerId: body.p_customer_id,
      });
      if (failNextFollowRead) {
        failNextFollowRead = false;
        return jsonResponse({ message: "Unavailable" }, 503);
      }

      return jsonResponse({
        isFollowing:
          body.p_customer_id === null
            ? null
            : followedCustomers.has(body.p_customer_id),
        followerCount: followedCustomers.size,
      });
    }

    if (url.pathname.endsWith("/rpc/set_daavi_customer_follow")) {
      followRpcRequests.push({
        method: init.method,
        customerId: body.p_customer_id,
        isFollowing: body.p_is_following,
      });
      if (body.p_is_following) {
        followedCustomers.add(body.p_customer_id);
      } else {
        followedCustomers.delete(body.p_customer_id);
      }
      return jsonResponse({
        isFollowing: followedCustomers.has(body.p_customer_id),
        followerCount: followedCustomers.size,
      });
    }

    if (url.pathname.endsWith("/customer_identities")) {
      if (init.method === "POST") {
        const row = {
          id: randomUUID(),
          tiktok_name: body.tiktok_name,
          registered_at: new Date().toISOString(),
          last_seen_at: body.last_seen_at,
          device_token_hash: body.device_token_hash,
          metadata: body.metadata,
        };
        customerRows.push(row);
        return jsonResponse([row]);
      }

      if (init.method === "GET") {
        const hashFilter = url.searchParams.get("device_token_hash");
        const matchingRows = hashFilter
          ? customerRows.filter(
              (row) => `eq.${row.device_token_hash}` === hashFilter,
            )
          : [];
        return jsonResponse(matchingRows);
      }

      if (init.method === "PATCH") {
        const idFilter = url.searchParams.get("id");
        const matchingRows = customerRows.filter(
          (row) => `eq.${row.id}` === idFilter,
        );
        for (const row of matchingRows) {
          Object.assign(row, body);
        }
        return jsonResponse(matchingRows);
      }
    }

    throw new Error(`Unexpected mocked Supabase request: ${url.pathname}`);
  },
});

const testPasswordHash = await bcrypt.hash(
  randomBytes(32).toString("base64url"),
  12,
);
const environment = {
  NODE_ENV: "development",
  DEV_AUTH_USERNAME: "follow-test-owner",
  DEV_AUTH_PASSWORD_HASH: testPasswordHash,
  DEV_SESSION_SECRET: randomBytes(32).toString("base64url"),
  DEV_ADMIN_USERNAME: "follow-test-developer",
  DEV_ADMIN_PASSWORD_HASH: testPasswordHash,
  SUPABASE_EXPECTED_PROJECT_REF: "abcdefghijklmnopqrst",
  SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
};

const app = createApp({
  env: environment,
  customerIdentityStore,
  startPushDeliveryWorker: false,
});
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;

test("follow routes use the configured customer identity store and preserve follow state", async () => {
  assert.equal(customerIdentityStore.isConfigured, true);

  const anonymousResponse = await fetch(`${origin}/api/live-room/follow`);
  assert.equal(anonymousResponse.status, 200);
  assert.deepEqual(await anonymousResponse.json(), {
    isFollowing: null,
    followerCount: 0,
  });
  assert.deepEqual(followRpcRequests[0], {
    method: "POST",
    customerId: null,
  });

  const registration = await fetch(`${origin}/api/customer/identity`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tiktokName: "@FollowTest" }),
  });
  assert.equal(registration.status, 201);
  const { customer } = await registration.json();
  const cookie = registration.headers.get("set-cookie").split(";")[0];

  const initialStateResponse = await fetch(`${origin}/api/live-room/follow`, {
    headers: { Cookie: cookie },
  });
  assert.equal(initialStateResponse.status, 200);
  assert.deepEqual(await initialStateResponse.json(), {
    isFollowing: false,
    followerCount: 0,
  });
  assert.deepEqual(followRpcRequests.at(-1), {
    method: "POST",
    customerId: customer.id,
  });

  const followResponse = await fetch(`${origin}/api/live-room/follow`, {
    method: "POST",
    headers: {
      Cookie: cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ isFollowing: true }),
  });
  assert.equal(followResponse.status, 200);
  assert.deepEqual(await followResponse.json(), {
    isFollowing: true,
    followerCount: 1,
  });

  const followedState = await fetch(`${origin}/api/live-room/follow`, {
    headers: { Cookie: cookie },
  });
  assert.equal(followedState.status, 200);
  assert.deepEqual(await followedState.json(), {
    isFollowing: true,
    followerCount: 1,
  });

  const unfollowResponse = await fetch(`${origin}/api/live-room/follow`, {
    method: "POST",
    headers: {
      Cookie: cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ isFollowing: false }),
  });
  assert.equal(unfollowResponse.status, 200);
  assert.deepEqual(await unfollowResponse.json(), {
    isFollowing: false,
    followerCount: 0,
  });
});

test("follow-state database errors are returned safely instead of a default state", async () => {
  failNextFollowRead = true;

  const response = await fetch(`${origin}/api/live-room/follow`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "The backend request could not be completed.",
  });
});

test.after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
});

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
