import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseControlCentre } from "../src/databaseControlCentre.js";

const rpcNames = [
  "set_live_room_youtube",
  "set_live_room_session",
  "create_live_message",
  "create_live_reaction",
  "remove_live_message",
  "update_live_claim",
  "save_live_announcement",
  "save_business_announcement",
  "delete_live_announcement",
  "save_business_settings",
  "save_business_settings_with_payment_instructions",
  "save_live_session_overlay",
  "record_live_room_audit",
  "page_live_messages",
  "record_dashboard_auth_event",
  "set_live_data_retention_settings",
  "preview_live_data_cleanup",
  "run_live_data_cleanup",
  "get_daavi_database_overview",
  "get_daavi_database_diagnostics",
  "get_push_notification_delivery_summary",
];
const deliverySummary = {
  pendingDeliveries: 1,
  processingDeliveries: 2,
  deliveredNotifications: 3,
  failedDeliveries: 4,
  retryableFailures: 5,
  expiredSubscriptions: 6,
  lastSuccessfulDelivery: new Date().toISOString(),
};

test("database readiness verifies API, expected tables, RPCs, and real counts", async () => {
  const requests = [];
  const centre = new DatabaseControlCentre({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      requests.push({ url, init });
      assert.equal(init.headers.apikey, "server-only-test-key");
      if (url.pathname === "/rest/v1/") {
        return jsonResponse({
          paths: Object.fromEntries(
            rpcNames.map((name) => [`/rpc/${name}`, {}]),
          ),
        });
      }
      if (url.pathname.endsWith("/rpc/get_daavi_database_overview")) {
        return jsonResponse({
          checkedAt: new Date().toISOString(),
          recordCounts: { comments: 17, claims: 2 },
        });
      }
      if (url.pathname.endsWith("/rpc/get_daavi_database_diagnostics")) {
        return jsonResponse({ checkedAt: new Date().toISOString(), tables: [] });
      }
      if (url.pathname.endsWith("/rpc/preview_live_data_cleanup")) {
        return jsonResponse({ comments: 0, unresolvedClaimsPreserved: 2 });
      }
      if (url.pathname.endsWith("/rpc/page_live_messages")) {
        return jsonResponse([]);
      }
      if (url.pathname.endsWith("/rpc/get_push_notification_delivery_summary")) {
        return jsonResponse(deliverySummary);
      }
      if (url.pathname.endsWith("/live_data_retention_settings")) {
        return jsonResponse([
          {
            comments_after_session_days: 30,
            reactions_after_session_days: 1,
            resolved_claims_after_update_days: 30,
            expired_push_after_days: 30,
            push_notification_markers_after_session_days: 30,
            updated_at: new Date().toISOString(),
            updated_by_role: "system",
            updated_by_identity: "initial-configuration",
          },
        ]);
      }
      if (url.pathname.endsWith("/database_cleanup_runs")) {
        return jsonResponse([]);
      }
      if (init.method === "GET") {
        return jsonResponse([]);
      }
      return new Response(null, { status: 404 });
    },
  });

  const result = await centre.inspect();
  assert.equal(result.apiReachable, true);
  assert.equal(result.requiredTablesAvailable, true);
  assert.equal(result.requiredRpcsAvailable, true);
  assert.equal(result.requiredRpcsExecutable, true);
  assert.equal(result.paginationRpcOperational, true);
  assert.equal(result.databaseOperational, true);
  assert.equal(result.rpcs.set_live_room_session.executable, null);
  assert.equal(
    result.requiredRpcsNotExecuted.includes("set_live_room_session"),
    true,
  );
  assert.equal(result.rpcs.page_live_messages.executable, true);
  assert.equal(result.recordCounts.comments, 17);
  assert.deepEqual(result.pushNotificationDelivery, deliverySummary);
  assert.equal(result.retention.commentsAfterSessionDays, 30);
  assert.equal(result.cleanupPreview.unresolvedClaimsPreserved, 2);
  assert.equal(result.errors.length, 0);
  assert.equal(requests.some(({ init }) => init.method === "DELETE"), false);
  assert.equal(requests.some(({ init }) => init.method === "PATCH"), false);
});

test("database readiness reports missing schema without claiming operation", async () => {
  const centre = new DatabaseControlCentre({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      if (url.pathname === "/rest/v1/") {
        return jsonResponse({ paths: {} });
      }
      if (url.pathname.endsWith("/live_claims")) {
        return new Response("{}", { status: 404 });
      }
      if (init.method === "GET") {
        return jsonResponse([]);
      }
      return new Response("{}", { status: 404 });
    },
  });

  const result = await centre.inspect();
  assert.equal(result.apiReachable, true);
  assert.equal(result.tables.live_claims.available, false);
  assert.equal(result.requiredTablesAvailable, false);
  assert.equal(result.requiredRpcsAvailable, false);
  assert.equal(result.requiredRpcsExecutable, false);
  assert.equal(result.databaseOperational, false);
  assert.equal(result.recordCounts, null);
});

test("database readiness rejects an advertised but failing pagination RPC", async () => {
  const centre = new DatabaseControlCentre({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      if (url.pathname === "/rest/v1/") {
        return jsonResponse({
          paths: Object.fromEntries(
            rpcNames.map((name) => [`/rpc/${name}`, {}]),
          ),
        });
      }
      if (url.pathname.endsWith("/rpc/page_live_messages")) {
        return new Response("{}", { status: 500 });
      }
      if (url.pathname.endsWith("/rpc/get_daavi_database_overview")) {
        return jsonResponse({ recordCounts: { comments: 1 } });
      }
      if (url.pathname.endsWith("/rpc/get_daavi_database_diagnostics")) {
        return jsonResponse({ tables: [] });
      }
      if (url.pathname.endsWith("/rpc/preview_live_data_cleanup")) {
        return jsonResponse({ comments: 0 });
      }
      if (url.pathname.endsWith("/live_data_retention_settings")) {
        return jsonResponse([
          {
            comments_after_session_days: 30,
            reactions_after_session_days: 1,
            resolved_claims_after_update_days: 30,
            expired_push_after_days: 30,
            push_notification_markers_after_session_days: 30,
            updated_at: new Date().toISOString(),
            updated_by_role: "system",
            updated_by_identity: "initial-configuration",
          },
        ]);
      }
      if (url.pathname.endsWith("/database_cleanup_runs")) {
        return jsonResponse([]);
      }
      if (init.method === "GET") {
        return jsonResponse([]);
      }
      return new Response("{}", { status: 404 });
    },
  });

  const result = await centre.inspect();
  assert.equal(result.apiReachable, true);
  assert.equal(result.requiredTablesAvailable, true);
  assert.equal(result.requiredRpcsAvailable, true);
  assert.equal(result.paginationRpcOperational, false);
  assert.equal(result.requiredRpcsExecutable, false);
  assert.equal(result.rpcs.page_live_messages.executable, false);
  assert.equal(result.databaseOperational, false);
  assert.ok(result.errors.some((error) => error.startsWith("Comment pagination RPC:")));
});

test("database readiness distinguishes missing credentials without probing", async () => {
  let requests = 0;
  const centre = new DatabaseControlCentre({
    supabaseUrl: "https://project.example.invalid",
    fetchImpl: async () => {
      requests += 1;
      throw new Error("should not be called");
    },
  });
  const result = await centre.inspect();
  assert.equal(result.configured, false);
  assert.equal(result.apiReachable, false);
  assert.equal(result.databaseOperational, false);
  assert.equal(requests, 0);
});

test("database readiness marks each failed read-only health RPC degraded", async () => {
  for (const failedRpc of [
    "page_live_messages",
    "preview_live_data_cleanup",
    "get_daavi_database_overview",
    "get_daavi_database_diagnostics",
    "get_push_notification_delivery_summary",
  ]) {
    const centre = new DatabaseControlCentre({
      supabaseUrl: "https://project.example.invalid",
      serviceRoleKey: "server-only-test-key",
      fetchImpl: createHealthyFetch(failedRpc),
    });
    const result = await centre.inspect();
    assert.equal(result.rpcs[failedRpc].advertised, true, failedRpc);
    assert.equal(result.rpcs[failedRpc].executable, false, failedRpc);
    assert.equal(result.requiredRpcsExecutable, false, failedRpc);
    assert.equal(result.databaseOperational, false, failedRpc);
  }
});

test("database readiness remains responsive when Supabase does not answer", async () => {
  const centre = new DatabaseControlCentre({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    requestTimeoutMs: 20,
    fetchImpl: (_input, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      }),
  });
  const startedAt = Date.now();
  const result = await centre.inspect();
  assert.equal(result.apiReachable, false);
  assert.equal(result.databaseOperational, false);
  assert.ok(Date.now() - startedAt < 1_000);
});

function createHealthyFetch(failedRpc = null) {
  return async (input, init) => {
    const url = new URL(input);
    if (url.pathname === "/rest/v1/") {
      return jsonResponse({
        paths: Object.fromEntries(rpcNames.map((name) => [`/rpc/${name}`, {}])),
      });
    }
    if (
      failedRpc &&
      url.pathname.endsWith(`/rpc/${failedRpc}`)
    ) {
      return new Response("internal details", { status: 500 });
    }
    if (url.pathname.endsWith("/rpc/get_daavi_database_overview")) {
      return jsonResponse({ recordCounts: {} });
    }
    if (url.pathname.endsWith("/rpc/get_daavi_database_diagnostics")) {
      return jsonResponse({ tables: [] });
    }
    if (url.pathname.endsWith("/rpc/preview_live_data_cleanup")) {
      return jsonResponse({ comments: 0 });
    }
    if (url.pathname.endsWith("/rpc/page_live_messages")) {
      return jsonResponse([]);
    }
    if (url.pathname.endsWith("/rpc/get_push_notification_delivery_summary")) {
      return jsonResponse(deliverySummary);
    }
    if (url.pathname.endsWith("/live_data_retention_settings")) {
      return jsonResponse([
        {
          comments_after_session_days: 30,
          reactions_after_session_days: 1,
          resolved_claims_after_update_days: 30,
          expired_push_after_days: 30,
          push_notification_markers_after_session_days: 30,
          updated_at: new Date().toISOString(),
          updated_by_role: "system",
          updated_by_identity: "initial-configuration",
        },
      ]);
    }
    if (url.pathname.endsWith("/database_cleanup_runs")) {
      return jsonResponse([]);
    }
    if (init.method === "GET") {
      return jsonResponse([]);
    }
    return new Response("{}", { status: 404 });
  };
}

function jsonResponse(value) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
