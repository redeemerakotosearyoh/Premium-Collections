import assert from "node:assert/strict";
import test from "node:test";
import { SupabaseRestClient } from "../src/supabaseRestClient.js";

test("Supabase request timeout includes response-body reads", async () => {
  const client = new SupabaseRestClient({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    requestTimeoutMs: 20,
    fetchImpl: async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("["));
          },
        }),
      ),
  });
  const startedAt = Date.now();

  await assert.rejects(
    client.request("GET", "live_room_state"),
    /Supabase request timed out/,
  );
  assert.ok(Date.now() - startedAt < 500);
});
