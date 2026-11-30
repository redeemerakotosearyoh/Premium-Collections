import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { SharedLiveOperationsStore } from "../src/sharedLiveOperationsStore.js";
import { SupabaseLiveRoomStore } from "../src/supabaseLiveRoomStore.js";
import { compareLiveMessageOrder } from "../../src/features/live/useSharedLiveOperations.ts";

const sessionId = randomUUID();
const now = new Date().toISOString();
const liveState = {
  youtube_video_id: "dQw4w9WgXcQ",
  youtube_updated_at: now,
  youtube_updated_by: "developer",
  youtube_updated_by_identity: "websterdeveloper",
  session_id: sessionId,
  session_video_id: "dQw4w9WgXcQ",
  session_status: "live",
  session_started_at: now,
  session_ended_at: null,
  session_updated_at: now,
  session_updated_by: "developer",
  session_updated_by_identity: "websterdeveloper",
};

test("Supabase stores use server-only credentials and retain Developer actor attribution", async () => {
  const requests = [];
  const fetchStub = async (input, init) => {
    const url = new URL(input);
    requests.push({ url, init });
    assert.equal(init.headers.apikey, "server-only-test-key");
    assert.equal(init.headers.Authorization, "Bearer server-only-test-key");

    if (url.pathname.endsWith("/live_room_state")) {
      return jsonResponse([liveState]);
    }
    if (url.pathname.endsWith("/business_settings")) {
      return jsonResponse([
        {
          mobile_money_number: "024 000 0000",
          mobile_money_account_name: "Daavi",
          whatsapp_number: "",
          delivery_information: "",
          shopping_instructions: "",
          payment_instructions: "",
          updated_at: now,
          updated_by: "developer",
        },
      ]);
    }
    if (url.pathname.endsWith("/business_announcements")) {
      return jsonResponse([]);
    }
    if (url.pathname.endsWith("/live_session_overlays")) {
      return jsonResponse([]);
    }
    if (
      url.pathname.endsWith("/live_messages") ||
      url.pathname.endsWith("/live_reactions") ||
      url.pathname.endsWith("/live_claims") ||
      url.pathname.endsWith("/live_session_history") ||
      url.pathname.endsWith("/audit_logs")
    ) {
      return jsonResponse([]);
    }
    if (url.pathname.endsWith("/rpc/create_live_message")) {
      const body = JSON.parse(init.body);
      assert.equal(body.p_actor_role, "developer");
      assert.equal(body.p_actor_identity, "websterdeveloper");
      assert.equal(body.p_author_name, "Developer");
      return jsonResponse({
        message: {
          id: randomUUID(),
          sessionId,
          customerId: null,
          authorName: "Developer",
          actorRole: "developer",
          message: "We are live.",
          createdAt: now,
          removedAt: null,
        },
        claim: null,
      });
    }
    if (url.pathname.endsWith("/rpc/set_live_room_session")) {
      const body = JSON.parse(init.body);
      assert.equal(body.p_actor_role, "developer");
      assert.equal(body.p_actor_identity, "websterdeveloper");
      assert.equal(body.p_is_live, true);
      return jsonResponse({
        session: {
          sessionId,
          videoId: "dQw4w9WgXcQ",
          status: "live",
          startedAt: now,
          endedAt: null,
          updatedAt: now,
          updatedBy: "developer",
          updatedByIdentity: "websterdeveloper",
        },
        changed: true,
      });
    }
    if (url.pathname.endsWith("/rpc/set_live_room_youtube")) {
      const body = JSON.parse(init.body);
      assert.equal(body.p_actor_identity, "websterdeveloper");
      return jsonResponse({
        connection: {
          videoId: "dQw4w9WgXcQ",
          status: "live",
          verifiedAt: now,
          updatedAt: now,
          updatedBy: "developer",
          updatedByIdentity: "websterdeveloper",
        },
      });
    }
    if (url.pathname.endsWith("/rpc/record_live_room_audit")) {
      const body = JSON.parse(init.body);
      assert.equal(body.p_actor_role, "developer");
      assert.equal(body.p_actor_identity, "websterdeveloper");
      assert.equal(body.p_action, "push.diagnostic.requested");
      return jsonResponse({ recorded: true });
    }
    return new Response(null, { status: 404 });
  };

  const operationsStore = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: fetchStub,
  });
  const snapshot = await operationsStore.getSnapshot(sessionId, {
    isAdmin: true,
  });
  assert.equal(snapshot.persistenceMode, "supabase");
  assert.equal(snapshot.businessSettings.mobileMoneyAccountName, "Daavi");
  assert.deepEqual(snapshot.claims, []);
  assert.equal(JSON.stringify(snapshot).includes("server-only-test-key"), false);

  const created = await operationsStore.createMessage({
    sessionId,
    customerId: null,
    authorName: "Developer",
    actorRole: "developer",
    actorIdentity: "websterdeveloper",
    message: "We are live.",
  });
  assert.equal(created.message.actorRole, "developer");
  assert.deepEqual(
    await operationsStore.recordAudit(
      "developer",
      "websterdeveloper",
      "push.diagnostic.requested",
      "push-notification",
      { audience: "all-subscribed-devices" },
    ),
    { recorded: true },
  );

  const roomStore = new SupabaseLiveRoomStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: fetchStub,
  });
  assert.deepEqual(await roomStore.getLiveSession(), {
    sessionId,
    videoId: "dQw4w9WgXcQ",
    status: "live",
    startedAt: now,
    endedAt: null,
    updatedAt: now,
    updatedBy: "developer",
  });
  const mutation = await roomStore.setLiveSession(
    true,
    "developer",
    "dQw4w9WgXcQ",
    "websterdeveloper",
  );
  assert.equal(mutation.changed, true);
  assert.equal(mutation.session.updatedBy, "developer");
  assert.equal(mutation.session.updatedByIdentity, undefined);
  const connection = await roomStore.setYouTubeConnection(
    "dQw4w9WgXcQ",
    "developer",
    "websterdeveloper",
  );
  assert.equal(connection.updatedBy, "developer");
  assert.equal(connection.updatedByIdentity, undefined);
  assert.ok(
    requests.some((request) =>
      request.url.pathname.endsWith("/rpc/create_live_message"),
    ),
  );
});

test("claims with expired comment links remain readable with their status history", async () => {
  const claimId = randomUUID();
  const historyId = randomUUID();
  const claimRow = {
    id: claimId,
    message_id: null,
    session_id: sessionId,
    customer_id: null,
    tiktok_name: "@AmaStyle",
    status: "labelled",
    garment_label: "Blue dress",
    notes: "Keep for pickup",
    created_at: now,
    updated_at: now,
    updated_by: "developer",
  };
  const fetchStub = async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/business_settings")) {
      return jsonResponse([
        {
          mobile_money_number: "",
          mobile_money_account_name: "",
          whatsapp_number: "",
          delivery_information: "",
          shopping_instructions: "",
          payment_instructions: "",
          updated_at: now,
          updated_by: null,
        },
      ]);
    }
    if (url.pathname.endsWith("/business_announcements")) {
      return jsonResponse([]);
    }
    if (url.pathname.endsWith("/live_session_overlays")) {
      return jsonResponse([]);
    }
    if (
      url.pathname.endsWith("/live_messages") ||
      url.pathname.endsWith("/live_reactions") ||
      url.pathname.endsWith("/live_session_history") ||
      url.pathname.endsWith("/audit_logs")
    ) {
      return jsonResponse([]);
    }
    if (url.pathname.endsWith("/live_claims")) {
      return jsonResponse([claimRow]);
    }
    if (url.pathname.endsWith("/live_claim_status_history")) {
      return jsonResponse([
        {
          id: historyId,
          claim_id: claimId,
          from_status: "new",
          to_status: "labelled",
          actor_role: "developer",
          actor_identity: "websterdeveloper",
          changed_at: now,
        },
      ]);
    }
    if (url.pathname.endsWith("/rpc/update_live_claim")) {
      return jsonResponse({
        id: claimId,
        messageId: null,
        sessionId,
        customerId: null,
        tiktokName: "@AmaStyle",
        status: "labelled",
        garmentLabel: "Blue dress",
        notes: "Keep for pickup",
        createdAt: now,
        updatedAt: now,
        updatedBy: "developer",
      });
    }
    return new Response(null, { status: 404 });
  };
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: fetchStub,
  });

  const snapshot = await store.getSnapshot(sessionId, { isAdmin: true });
  assert.equal(snapshot.claims[0].messageId, null);
  assert.equal(snapshot.claims[0].tiktokName, "@AmaStyle");
  assert.deepEqual(snapshot.claims[0].statusHistory, [
    {
      id: historyId,
      claimId,
      fromStatus: "new",
      toStatus: "labelled",
      actorRole: "developer",
      actorIdentity: "websterdeveloper",
      changedAt: now,
    },
  ]);
  const updated = await store.updateClaim(claimId, {
    status: "labelled",
    garmentLabel: "Blue dress",
    notes: "Keep for pickup",
    actorRole: "developer",
    actorIdentity: "websterdeveloper",
  });
  assert.equal(updated.messageId, null);
});

test("local comment cursors are stable for equal timestamps and return no duplicates", async () => {
  const directory = await mkdtemp(join(tmpdir(), "daavis-live-pages-"));
  const filePath = resolve(directory, "operations.json");
  const ids = [
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-000000000002",
    "00000000-0000-4000-8000-000000000003",
  ];
  await writeFile(
    filePath,
    JSON.stringify({
      messages: ids.map((id) => ({
        id,
        sessionId,
        customerId: null,
        authorName: "Customer",
        actorRole: "customer",
        message: id,
        createdAt: now,
        removedAt: null,
        removedBy: null,
      })),
      reactions: [],
      claims: [],
      announcements: [],
      auditLogs: [],
    }),
  );
  try {
    const store = new SharedLiveOperationsStore({ filePath });
    const newest = await store.getMessagePage(sessionId, { limit: 2 });
    assert.deepEqual(
      newest.messages.map((message) => message.id),
      ids.slice(1),
    );
    assert.equal(newest.hasMore, true);

    const older = await store.getMessagePage(sessionId, {
      beforeCreatedAt: newest.messages[0].createdAt,
      beforeId: newest.messages[0].id,
      limit: 2,
    });
    assert.deepEqual(
      older.messages.map((message) => message.id),
      ids.slice(0, 1),
    );
    assert.equal(older.hasMore, false);
    assert.equal(
      new Set([...newest.messages, ...older.messages].map((message) => message.id))
        .size,
      3,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("message ordering compares PostgreSQL fractional seconds beyond milliseconds", () => {
  const earlier = {
    id: "00000000-0000-4000-8000-000000000001",
    createdAt: "2026-03-04T05:06:07.123100Z",
  };
  const later = {
    id: "00000000-0000-4000-8000-000000000002",
    createdAt: "2026-03-04T05:06:07.123900Z",
  };
  assert.equal(compareLiveMessageOrder(earlier, later) < 0, true);
  assert.equal(compareLiveMessageOrder(later, earlier) > 0, true);
});

test("local comment cursors preserve ordering inside one millisecond", async () => {
  const directory = await mkdtemp(join(tmpdir(), "daavis-live-microsecond-pages-"));
  const filePath = resolve(directory, "operations.json");
  const messages = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      sessionId,
      customerId: null,
      authorName: "Customer",
      actorRole: "customer",
      message: "first",
      createdAt: "2026-03-04T05:06:07.123100Z",
      removedAt: null,
      removedBy: null,
    },
    {
      id: "00000000-0000-4000-8000-000000000002",
      sessionId,
      customerId: null,
      authorName: "Customer",
      actorRole: "customer",
      message: "second",
      createdAt: "2026-03-04T05:06:07.123900Z",
      removedAt: null,
      removedBy: null,
    },
    {
      id: "00000000-0000-4000-8000-000000000003",
      sessionId,
      customerId: null,
      authorName: "Customer",
      actorRole: "customer",
      message: "third",
      createdAt: "2026-03-04T05:06:07.124000Z",
      removedAt: null,
      removedBy: null,
    },
  ];
  await writeFile(
    filePath,
    JSON.stringify({
      messages,
      reactions: [],
      claims: [],
      announcements: [],
      auditLogs: [],
    }),
  );
  try {
    const store = new SharedLiveOperationsStore({ filePath });
    const newest = await store.getMessagePage(sessionId, { limit: 2 });
    assert.deepEqual(
      newest.messages.map((message) => message.id),
      messages.slice(1).map((message) => message.id),
    );
    const older = await store.getMessagePage(sessionId, {
      beforeCreatedAt: newest.messages[0].createdAt,
      beforeId: newest.messages[0].id,
      limit: 2,
    });
    assert.deepEqual(
      older.messages.map((message) => message.id),
      [messages[0].id],
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Supabase comment pages preserve microseconds and use the exact timestamp-ID cursor", async () => {
  const rows = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      session_id: sessionId,
      customer_id: null,
      author_name: "Customer",
      actor_role: "customer",
      message: "first",
      created_at: "2026-03-04T05:06:07.123100+00:00",
      removed_at: null,
      removed_by: null,
    },
    {
      id: "00000000-0000-4000-8000-000000000002",
      session_id: sessionId,
      customer_id: null,
      author_name: "Customer",
      actor_role: "customer",
      message: "second",
      created_at: "2026-03-04T05:06:07.123200+00:00",
      removed_at: null,
      removed_by: null,
    },
    {
      id: "00000000-0000-4000-8000-000000000003",
      session_id: sessionId,
      customer_id: null,
      author_name: "Customer",
      actor_role: "customer",
      message: "third",
      created_at: "2026-03-04T05:06:07.123900+00:00",
      removed_at: null,
      removed_by: null,
    },
  ];
  const cursors = [];
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      assert.equal(new URL(input).pathname.endsWith("/rpc/page_live_messages"), true);
      const body = JSON.parse(init.body);
      cursors.push([body.p_before_created_at, body.p_before_id]);
      return jsonResponse(
        body.p_before_created_at === null ? rows.slice(1) : rows.slice(0, 1),
      );
    },
  });

  const newest = await store.getMessagePage(sessionId, { limit: 2 });
  assert.deepEqual(
    newest.messages.map((message) => message.createdAt),
    [rows[1].created_at, rows[2].created_at],
  );
  const older = await store.getMessagePage(sessionId, {
    beforeCreatedAt: newest.messages[0].createdAt,
    beforeId: newest.messages[0].id,
    limit: 2,
  });
  assert.deepEqual(older.messages.map((message) => message.id), [rows[0].id]);
  assert.deepEqual(cursors, [
    [null, null],
    [rows[1].created_at, rows[1].id],
  ]);
  assert.equal(
    new Set([...newest.messages, ...older.messages].map((message) => message.id))
      .size,
    rows.length,
  );
});

test("dashboard authentication events persist sanitized audit data", async () => {
  const directory = await mkdtemp(join(tmpdir(), "daavis-live-auth-audit-"));
  const filePath = resolve(directory, "operations.json");
  try {
    const store = new SharedLiveOperationsStore({ filePath });
    await store.recordDashboardAuthEvent(
      "login.succeeded",
      "developer",
      "websterdeveloper",
    );
    await store.recordDashboardAuthEvent(
      "login.failed",
      "business-owner",
      null,
      "invalid_credentials",
    );
    const state = JSON.parse(await readFile(filePath, "utf8"));
    assert.deepEqual(
      state.auditLogs.map(({ actorRole, actorIdentity, action, details }) => ({
        actorRole,
        actorIdentity,
        action,
        details,
      })),
      [
        {
          actorRole: "developer",
          actorIdentity: "websterdeveloper",
          action: "auth.login.succeeded",
          details: {
            dashboardRole: "developer",
            failureCode: null,
          },
        },
        {
          actorRole: "system",
          actorIdentity: "dashboard-auth",
          action: "auth.login.failed",
          details: {
            dashboardRole: "business-owner",
            failureCode: "invalid_credentials",
          },
        },
      ],
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Supabase dashboard authentication audit uses the reviewed RPC signature", async () => {
  const requests = [];
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      requests.push({ url: new URL(input), init });
      return jsonResponse({ id: randomUUID(), action: "auth.login.failed" });
    },
  });
  await store.recordDashboardAuthEvent(
    "login.failed",
    "developer",
    null,
    "invalid_credentials",
  );
  assert.equal(
    requests[0].url.pathname.endsWith("/rpc/record_dashboard_auth_event"),
    true,
  );
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    p_event_type: "login.failed",
    p_subject_role: "developer",
    p_actor_identity: null,
    p_failure_code: "invalid_credentials",
  });
});

test("Supabase comment pages use the approved RPC and never fall back on failure", async () => {
  const requests = [];
  const fetchStub = async (input, init) => {
    requests.push({ url: new URL(input), init });
    return new Response(JSON.stringify({ message: "function not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  };
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: fetchStub,
  });
  const beforeId = randomUUID();

  await assert.rejects(
    store.getMessagePage(sessionId, {
      beforeCreatedAt: now,
      beforeId,
      limit: 50,
    }),
    (error) => error.status === 404,
  );
  assert.equal(requests.length, 1);
  assert.equal(
    requests[0].url.pathname.endsWith("/rpc/page_live_messages"),
    true,
  );
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    p_session_id: sessionId,
    p_before_created_at: now,
    p_before_id: beforeId,
    p_limit: 50,
    p_include_removed: false,
  });
});

test("local session overlays retain history, enforce session scope, and deactivate on session end", async () => {
  const directory = await mkdtemp(join(tmpdir(), "daavis-live-overlays-"));
  const filePath = resolve(directory, "operations.json");
  const otherSessionId = randomUUID();
  try {
    const store = new SharedLiveOperationsStore({ filePath });
    const created = await store.saveSessionOverlay(
      {
        id: null,
        sessionId,
        title: "New arrivals",
        message: "Tap the heart for today's looks.",
        position: "top-center",
        isActive: true,
        isPinned: true,
        expiresAt: null,
      },
      "business-owner",
      "daavi",
    );
    assert.equal(created.createdByRole, "business-owner");
    assert.equal(created.isPinned, true);
    assert.equal(
      (await store.getSnapshot(otherSessionId)).sessionOverlays.length,
      0,
    );
    assert.equal((await store.getSnapshot(sessionId)).sessionOverlays.length, 1);

    await store.deactivateSessionOverlays(sessionId, "developer", "websterdeveloper");
    const adminSnapshot = await store.getSnapshot(sessionId, { isAdmin: true });
    assert.equal(adminSnapshot.sessionOverlays.length, 1);
    assert.equal(adminSnapshot.sessionOverlays[0].isActive, false);
    assert.equal(adminSnapshot.sessionOverlays[0].isPinned, false);
    assert.equal(adminSnapshot.sessionOverlays[0].updatedByRole, "developer");
    assert.deepEqual((await store.getSnapshot(sessionId)).sessionOverlays, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("existing local announcement and settings files receive safe additive defaults", async () => {
  const directory = await mkdtemp(join(tmpdir(), "daavis-live-overlay-upgrade-"));
  const filePath = resolve(directory, "operations.json");
  try {
    await writeFile(
      filePath,
      JSON.stringify({
        messages: [],
        reactions: [],
        claims: [],
        announcements: [
          {
            id: randomUUID(),
            kind: "general",
            title: "Existing notice",
            message: "Saved before overlays were added.",
            isActive: true,
            isPinned: true,
            createdAt: now,
            updatedAt: now,
            createdBy: "business-owner",
            updatedBy: "business-owner",
          },
        ],
        businessSettings: {
          mobileMoneyNumber: "0240000000",
          shoppingInstructions: "Send W during the live.",
        },
        auditLogs: [],
      }),
    );
    const snapshot = await new SharedLiveOperationsStore({ filePath }).getSnapshot(
      sessionId,
      { isAdmin: true },
    );
    assert.equal(snapshot.announcements[0].overlayEnabled, false);
    assert.equal(snapshot.announcements[0].overlayPosition, "top-center");
    assert.equal(snapshot.businessSettings.mobileMoneyNumber, "0240000000");
    assert.equal(snapshot.businessSettings.paymentInstructions, "");
    assert.deepEqual(snapshot.sessionOverlays, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Supabase overlay and settings saves use the additive RPC contracts", async () => {
  const requests = [];
  const overlayId = randomUUID();
  const fetchStub = async (input, init) => {
    const url = new URL(input);
    const body = JSON.parse(init.body);
    requests.push({ url, body });
    if (url.pathname.endsWith("/rpc/save_business_announcement")) {
      return jsonResponse({
        id: randomUUID(),
        kind: body.p_kind,
        title: body.p_title,
        message: body.p_message,
        isActive: body.p_is_active,
        isPinned: body.p_is_pinned,
        overlayEnabled: body.p_overlay_enabled,
        overlayPosition: body.p_overlay_position,
        createdAt: now,
        updatedAt: now,
        createdBy: body.p_actor_role,
        updatedBy: body.p_actor_role,
      });
    }
    if (url.pathname.endsWith("/rpc/save_business_settings_with_payment_instructions")) {
      return jsonResponse({
        mobileMoneyNumber: body.p_mobile_money_number,
        mobileMoneyAccountName: body.p_mobile_money_account_name,
        whatsAppNumber: body.p_whatsapp_number,
        deliveryInformation: body.p_delivery_information,
        shoppingInstructions: body.p_shopping_instructions,
        paymentInstructions: body.p_payment_instructions,
        updatedAt: now,
        updatedBy: body.p_actor_role,
      });
    }
    if (url.pathname.endsWith("/rpc/save_live_session_overlay")) {
      return jsonResponse({
        id: overlayId,
        sessionId: body.p_session_id,
        title: body.p_title,
        message: body.p_message,
        position: body.p_position,
        isActive: body.p_is_active,
        isPinned: body.p_is_pinned,
        expiresAt: body.p_expires_at,
      });
    }
    return new Response(null, { status: 404 });
  };
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: fetchStub,
  });

  const announcement = await store.saveAnnouncement(
    {
      id: null,
      kind: "general",
      title: "Welcome",
      message: "New pieces are available.",
      isActive: true,
      isPinned: true,
      overlayEnabled: true,
      overlayPosition: "bottom-center",
    },
    "developer",
    "websterdeveloper",
  );
  assert.equal(announcement.overlayPosition, "bottom-center");
  const settings = await store.saveBusinessSettings(
    {
      mobileMoneyNumber: "0240000000",
      mobileMoneyAccountName: "Daavi",
      whatsAppNumber: "",
      deliveryInformation: "",
      shoppingInstructions: "",
      paymentInstructions: "Send payment reference by WhatsApp.",
    },
    "business-owner",
    "daavi",
  );
  assert.match(settings.paymentInstructions, /payment reference/);
  const overlay = await store.saveSessionOverlay(
    {
      id: null,
      sessionId,
      title: "",
      message: "A short-lived update.",
      position: "top-center",
      isActive: true,
      isPinned: true,
      expiresAt: null,
    },
    "business-owner",
    "daavi",
  );
  assert.equal(overlay.id, overlayId);
  assert.deepEqual(
    requests.map(({ url }) => url.pathname.split("/").pop()),
    [
      "save_business_announcement",
      "save_business_settings_with_payment_instructions",
      "save_live_session_overlay",
    ],
  );
  assert.equal(requests[0].body.p_overlay_enabled, true);
  assert.equal(requests[1].body.p_payment_instructions, settings.paymentInstructions);
  assert.equal(requests[2].body.p_actor_role, "business-owner");
});

function jsonResponse(value) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
