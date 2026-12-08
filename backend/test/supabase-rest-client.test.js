import assert from "node:assert/strict";
import test from "node:test";
import {
  SupabaseRestClient,
  SupabaseRestError,
} from "../src/supabaseRestClient.js";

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

test("Supabase REST errors preserve allowlisted JSON diagnostics", async () => {
  const cases = [
    {
      code: "42703",
      status: 400,
      message: "column live_room_state.youtube_readiness_epoch does not exist",
      hint: "Check the live_room_state schema.",
    },
    {
      code: "42883",
      status: 400,
      message:
        "function public.report_live_room_youtube_readiness(text) does not exist",
      hint: "No function matches the given name and argument types.",
    },
    {
      code: "42501",
      status: 403,
      message: "permission denied for table live_room_state",
      hint: "The schema cache must be reloaded.",
    },
  ];

  for (const { code, status, message, hint } of cases) {
    const error = await captureError(() =>
      createClient(
        new Response(
          JSON.stringify({
            code,
            message,
            details: "Key (email)=(customer@example.invalid) already exists.",
            hint,
            ignored: "unapproved field",
          }),
          { status },
        ),
      ).request("GET", "live_room_state"),
    );

    assert.ok(error instanceof SupabaseRestError);
    assert.equal(error.status, status);
    assert.equal(error.supabaseCode, code);
    assert.equal(error.supabaseMessage, message);
    assert.equal(error.supabaseDetails, null);
    assert.equal(error.supabaseHint, hint);
    assert.match(error.message, /^Supabase request failed \(HTTP \d+\)\.$/);
    assert.doesNotMatch(error.message, /youtube_readiness_epoch|permission denied/);
    assert.deepEqual(error.getDiagnosticMetadata(), {
      httpStatus: status,
      code,
      message,
      details: null,
      hint,
      bodyTooLarge: false,
      causeName: null,
    });
  }
});

test("Supabase REST errors tolerate non-JSON, empty, and unexpected error bodies", async () => {
  const bodies = [
    { body: "<html>gateway failure</html>", status: 502 },
    { body: "", status: 503 },
    { body: JSON.stringify(["not", "an", "error object"]), status: 400 },
    { body: JSON.stringify({ code: 42703, message: ["wrong type"] }), status: 400 },
  ];

  for (const { body, status } of bodies) {
    const error = await captureError(() =>
      createClient(new Response(body, { status })).request(
        "GET",
        "live_room_state",
      ),
    );
    assert.ok(error instanceof SupabaseRestError);
    assert.equal(error.status, status);
    assert.equal(error.supabaseCode, null);
    assert.equal(error.supabaseMessage, null);
    assert.equal(error.supabaseDetails, null);
    assert.equal(error.supabaseHint, null);
    assert.equal(error.getDiagnosticMetadata().bodyTooLarge, false);
    assert.doesNotMatch(JSON.stringify(error.getDiagnosticMetadata()), /gateway failure|not an error object/);
  }
});

test("Supabase REST error diagnostics omit missing optional fields", async () => {
  const error = await captureError(() =>
    createClient(
      new Response(JSON.stringify({ code: "42703" }), { status: 400 }),
    ).request("GET", "live_room_state"),
  );

  assert.equal(error.supabaseCode, "42703");
  assert.equal(error.supabaseMessage, null);
  assert.equal(error.supabaseDetails, null);
  assert.equal(error.supabaseHint, null);
});

test("Supabase diagnostics omit complete authorization and secret values", async () => {
  const secrets = [
    {
      field: "message",
      value: "Authorization: Basic base64-credential additional-token",
    },
    {
      field: "hint",
      value: "authorization: Bearer bearer-token extra-segment",
    },
    {
      field: "details",
      value: "Authorization: Basic detail-secret additional-credential",
    },
    {
      field: "message",
      value: "AUTHORIZATION: Digest username=alice, response=digest-secret",
    },
    {
      field: "hint",
      value: "password = 'two word secret' and trailing-value",
    },
    {
      field: "message",
      value: "SUPABASE_SERVICE_ROLE_KEY=service-key trailing-value",
    },
    {
      field: "hint",
      value: "API key: api-key-value trailing-value",
    },
    {
      field: "message",
      value:
        "column live_room_state.youtube_readiness_epoch does not exist https://user:database-secret@database.invalid/path?apikey=url-key",
    },
    {
      field: "hint",
      value: "Check postgres://user:database-secret@database.invalid/private schema.",
    },
  ];

  for (const { field, value } of secrets) {
    const body = {
      code: "42703",
      message: "column live_room_state.youtube_readiness_epoch does not exist",
      details: null,
      hint: "The schema cache must be reloaded.",
    };
    body[field] = value;
    const error = await captureError(() =>
      createClient(
        new Response(JSON.stringify(body), { status: 400 }),
      ).request("GET", "live_room_state"),
    );
    const diagnostics = error.getDiagnosticMetadata();
    assert.doesNotMatch(
      JSON.stringify(diagnostics),
      /base64-credential|bearer-token|digest-secret|two word secret|service-key|api-key-value|trailing-value|database-secret|url-key|database\.invalid/,
    );
    assert.equal(error.supabaseDetails, null);
    assert.doesNotMatch(
      JSON.stringify(error),
      /base64-credential|bearer-token|digest-secret|service-key|api-key-value|database-secret|url-key|database\.invalid/,
    );
  }
});

test("Supabase diagnostics redact personal values and omit unsafe SQL details", async () => {
  const error = await captureError(() =>
    createClient(
      new Response(
        JSON.stringify({
          code: "22P02",
          message:
            'invalid input syntax for type uuid: "00000000-0000-4000-8000-000000000123"',
          details:
            'Failing row contains (customer@example.invalid, 024 123 4567).',
          hint: "The schema cache must be reloaded.",
        }),
        { status: 400 },
      ),
    ).request("GET", "live_room_state"),
  );
  const diagnostics = error.getDiagnosticMetadata();

  assert.equal(
    diagnostics.message,
    "invalid input syntax for type uuid: [REDACTED_VALUE]",
  );
  assert.equal(diagnostics.details, null);
  assert.equal(diagnostics.hint, "The schema cache must be reloaded.");
  assert.doesNotMatch(JSON.stringify(diagnostics), /customer@example|024 123 4567|00000000-0000/);
});

test("Supabase error diagnostics reject oversized messages", async () => {
  const oversizedMessage = `function public.${"f".repeat(600)}(text) does not exist`;
  const error = await captureError(() =>
    createClient(
      new Response(
        JSON.stringify({ code: "42883", message: oversizedMessage }),
        { status: 400 },
      ),
    ).request("GET", "live_room_state"),
  );

  assert.equal(error.status, 400);
  assert.equal(error.supabaseCode, "42883");
  assert.equal(error.supabaseMessage, null);
  assert.doesNotMatch(JSON.stringify(error.getDiagnosticMetadata()), /f{40}/);
});

test("Supabase diagnostic code strings are bounded", async () => {
  const error = await captureError(() =>
    createClient(
      new Response(
        JSON.stringify({ code: "A".repeat(200) }),
        { status: 400 },
      ),
    ).request("GET", "live_room_state"),
  );

  assert.equal(error.supabaseCode, null);
  assert.doesNotMatch(
    JSON.stringify(error.getDiagnosticMetadata()),
    /A{40}/,
  );
});

test("Supabase error response bodies are bounded and discarded when oversized", async () => {
  const marker = "unretained-oversized-response-marker";
  const content = JSON.stringify({
    code: "42703",
    message: "column live_room_state.youtube_readiness_epoch does not exist",
    details: marker,
  }).padEnd(20 * 1024, "x");
  let cancelCalled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(content));
    },
    cancel() {
      cancelCalled = true;
    },
  });
  const error = await captureError(() =>
    createClient(new Response(body, { status: 400 })).request(
      "GET",
      "live_room_state",
    ),
  );

  assert.equal(error.status, 400);
  assert.equal(error.supabaseCode, null);
  assert.equal(error.supabaseMessage, null);
  assert.equal(error.bodyTooLarge, true);
  assert.equal(error.getDiagnosticMetadata().bodyTooLarge, true);
  assert.equal(cancelCalled, true);
  assert.doesNotMatch(JSON.stringify(error.getDiagnosticMetadata()), new RegExp(marker));
});

test("Supabase REST errors preserve a response-body read cause", async () => {
  const cause = new Error("response stream failed");
  const error = await captureError(() =>
    createClient({
      status: 502,
      ok: false,
      body: new ReadableStream({
        start(controller) {
          controller.error(cause);
        },
      }),
    }).request("GET", "live_room_state"),
  );

  assert.strictEqual(error.cause, cause);
  assert.equal(error.getDiagnosticMetadata().causeName, "Error");
});

test("probeApi preserves structured unsuccessful-response diagnostics", async () => {
  const error = await captureError(() =>
    createClient(
      new Response(
        JSON.stringify({
          code: "42501",
          message: "permission denied for table live_room_state",
        }),
        { status: 403 },
      ),
    ).probeApi(),
  );

  assert.ok(error instanceof SupabaseRestError);
  assert.equal(error.status, 403);
  assert.equal(error.supabaseCode, "42501");
  assert.equal(
    error.supabaseMessage,
    "permission denied for table live_room_state",
  );
  assert.equal(error.supabaseDetails, null);
  assert.equal(error.supabaseHint, null);
});

test("probeApi bounds unsuccessful response bodies", async () => {
  const marker = "unretained-probe-body-marker";
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(
        new TextEncoder().encode(`${marker}${"x".repeat(20 * 1024)}`),
      );
    },
  });
  const error = await captureError(() =>
    createClient(new Response(body, { status: 502 })).probeApi(),
  );

  assert.equal(error.status, 502);
  assert.equal(error.bodyTooLarge, true);
  assert.doesNotMatch(JSON.stringify(error.getDiagnosticMetadata()), new RegExp(marker));
});

function createClient(response) {
  return new SupabaseRestClient({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "mock-only-test-key",
    fetchImpl: async () =>
      typeof response === "function" ? response() : response,
  });
}

async function captureError(action) {
  try {
    await action();
  } catch (error) {
    return error;
  }
  assert.fail("Expected the mocked Supabase request to fail.");
}
