import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { SharedLiveOperationsStore } from "../src/sharedLiveOperationsStore.js";
import { SupabaseLiveRoomStore } from "../src/supabaseLiveRoomStore.js";
import {
  canCustomerEnterLiveSession,
  canCustomerRemainInLiveSession,
} from "../../src/features/live/sharedLiveSessionContext.ts";
import { getCustomerAutoEntrySessionId } from "../../src/features/live/customerAutoEntry.ts";
import { compareLiveMessageOrder } from "../../src/features/live/useSharedLiveOperations.ts";

const sessionId = randomUUID();
const now = new Date().toISOString();
const activeViewerId = "a9000000-0000-4000-8000-000000000003";
const newestReactionRows = [
  {
    id: "f9000000-0000-4000-8000-000000000002",
    session_id: sessionId,
    customer_id: "a9000000-0000-4000-8000-000000000001",
    author_name: "@Later",
    actor_role: "customer",
    emoji: "🌹",
    created_at: "2026-12-02T10:00:02.000Z",
  },
  {
    id: "f9000000-0000-4000-8000-000000000001",
    session_id: sessionId,
    customer_id: "a9000000-0000-4000-8000-000000000001",
    author_name: "@Earlier",
    actor_role: "customer",
    emoji: "❤️",
    created_at: "2026-12-02T10:00:01.000Z",
  },
];
const liveState = {
  youtube_video_id: "dQw4w9WgXcQ",
  youtube_readiness_epoch: 3,
  youtube_status: "live",
  youtube_verified_at: now,
  youtube_updated_at: now,
  youtube_updated_by: "developer",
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

test("customer live entry follows the active app session", () => {
  const session = {
    sessionId,
    videoId: "dQw4w9WgXcQ",
    status: "live",
    entryVerification: "youtube-confirmed",
    playbackStatus: "playing",
    playbackReady: true,
    startedAt: now,
    endedAt: null,
    updatedAt: now,
    updatedBy: "business-owner",
  };
  assert.equal(canCustomerEnterLiveSession(session), true);
  assert.equal(canCustomerRemainInLiveSession(session), true);
  assert.equal(
    canCustomerEnterLiveSession({ ...session, playbackReady: false }),
    true,
  );
  assert.equal(
    canCustomerEnterLiveSession({ ...session, playbackStatus: "buffering" }),
    true,
  );
  assert.equal(
    canCustomerEnterLiveSession({ ...session, entryVerification: null }),
    true,
  );
  assert.equal(
    canCustomerEnterLiveSession({ ...session, status: "offline" }),
    false,
  );
  assert.equal(
    canCustomerRemainInLiveSession({ ...session, status: "offline" }),
    false,
  );
});

test("customer auto-entry follows the active app session and remains reusable", () => {
  const session = {
    sessionId,
    videoId: "dQw4w9WgXcQ",
    status: "live",
    readinessEpoch: 3,
    entryVerification: "youtube-confirmed",
    playbackStatus: "playing",
    playbackReady: true,
    startedAt: now,
    endedAt: null,
    updatedAt: now,
    updatedBy: "business-owner",
  };
  const options = {
    session,
    customerId: activeViewerId,
    isCustomerRoute: true,
    shouldShowInstallLanding: false,
    isEditingCustomerName: false,
    sessionIsLoading: false,
    sessionError: null,
  };

  assert.equal(getCustomerAutoEntrySessionId(options), sessionId);
  assert.equal(
    getCustomerAutoEntrySessionId({
      ...options,
      session: { ...session, playbackReady: false },
    }),
    sessionId,
  );
  assert.equal(
    getCustomerAutoEntrySessionId({
      ...options,
      session: { ...session, isPaused: true },
    }),
    sessionId,
  );
  assert.equal(
    getCustomerAutoEntrySessionId({
      ...options,
      session: { ...session, status: "offline" },
    }),
    null,
  );
  assert.equal(
    getCustomerAutoEntrySessionId({
      ...options,
      session: { ...session, videoId: "othervideo1" },
    }),
    sessionId,
  );
  assert.equal(getCustomerAutoEntrySessionId(options), sessionId);
  const nextSessionId = randomUUID();
  assert.equal(
    getCustomerAutoEntrySessionId({
      ...options,
      session: { ...session, sessionId: nextSessionId },
    }),
    nextSessionId,
  );
  assert.equal(
    getCustomerAutoEntrySessionId({
      ...options,
      isCustomerRoute: false,
    }),
    null,
  );
  assert.equal(
    getCustomerAutoEntrySessionId({
      ...options,
      shouldShowInstallLanding: true,
    }),
    null,
  );
  assert.equal(
    getCustomerAutoEntrySessionId({
      ...options,
      customerId: null,
    }),
    null,
  );
  assert.equal(
    getCustomerAutoEntrySessionId({
      ...options,
      sessionIsLoading: true,
    }),
    null,
  );
  assert.equal(
    getCustomerAutoEntrySessionId({
      ...options,
      session: { ...session, entryVerification: null },
    }),
    sessionId,
  );
});

test("Supabase stores use server-only credentials and retain Developer actor attribution", async () => {
  const requests = [];
  let snapshotMessages = [];
  let persistentLikeCount = 0;
  let persistentActorLikeCount = 0;
  const liveLikeBatches = new Map();
  let persistentViewer = null;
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
    if (url.pathname.endsWith("/live_customer_moderation")) {
      return jsonResponse([]);
    }
    if (url.pathname.endsWith("/live_messages")) {
      assert.equal(url.searchParams.get("limit"), "101");
      return jsonResponse(snapshotMessages);
    }
    if (url.pathname.endsWith("/rpc/get_daavi_follow_state")) {
      return jsonResponse({ isFollowing: null, followerCount: 0 });
    }
    if (url.pathname.endsWith("/rpc/get_live_room_summary")) {
      return jsonResponse({
        viewerCount: persistentViewer ? 1 : 0,
        likeCount: persistentLikeCount,
      });
    }
    if (url.pathname.endsWith("/rpc/get_live_room_viewers")) {
      return jsonResponse(persistentViewer ? [persistentViewer] : []);
    }
    if (url.pathname.endsWith("/rpc/heartbeat_live_room_viewer")) {
      const body = JSON.parse(init.body);
      assert.equal(body.p_session_id, sessionId);
      assert.equal(body.p_customer_id, activeViewerId);
      assert.equal(typeof body.p_client_id, "string");
      persistentViewer = {
        rank: 1,
        customerId: activeViewerId,
        actorRole: "customer",
        displayName: "@Aster",
        likeCount: persistentActorLikeCount,
        joinedAt: now,
        lastSeenAt: now,
      };
      return jsonResponse({ changed: true });
    }
    if (url.pathname.endsWith("/rpc/record_live_room_viewer_likes")) {
      const body = JSON.parse(init.body);
      assert.equal(body.p_session_id, sessionId);
      assert.equal(body.p_actor_role, "customer");
      assert.equal(body.p_actor_identity, activeViewerId);
      assert.equal(body.p_customer_id, activeViewerId);
      const existing = liveLikeBatches.get(body.p_request_id);
      if (!existing) {
        persistentLikeCount += body.p_count;
        persistentActorLikeCount += body.p_count;
        liveLikeBatches.set(body.p_request_id, body.p_count);
      } else {
        assert.equal(existing, body.p_count);
      }
      if (persistentViewer) {
        persistentViewer.likeCount = persistentActorLikeCount;
      }
      return jsonResponse({
        likeCount: persistentLikeCount,
        actorLikeCount: persistentActorLikeCount,
        activityEvent: {
          id: body.p_request_id,
          sessionId: body.p_session_id,
          type: "like",
          displayName: body.p_display_name,
          createdAt: now,
          requestId: body.p_request_id,
        },
      });
    }
    if (
      url.pathname.endsWith("/live_reactions") &&
      init.headers.Range === "0-0"
    ) {
      assert.equal(init.headers.Prefer, "count=exact");
      if (url.searchParams.get("emoji") === "eq.❤️") {
        return new Response("[]", {
          headers: {
            "content-range": "*/12",
            "content-type": "application/json",
          },
        });
      }
      assert.equal(url.searchParams.get("emoji"), "eq.🌹");
      return new Response("[]", {
        headers: {
          "content-range": "*/0",
          "content-type": "application/json",
        },
      });
    }
    if (
      url.pathname.endsWith("/live_messages") ||
      url.pathname.endsWith("/live_reactions") ||
      url.pathname.endsWith("/live_claims") ||
      url.pathname.endsWith("/live_session_history") ||
      url.pathname.endsWith("/audit_logs")
    ) {
      if (url.pathname.endsWith("/live_reactions")) {
        assert.equal(url.searchParams.get("order"), "created_at.desc,id.desc");
        assert.equal(url.searchParams.get("limit"), "100");
        return jsonResponse(newestReactionRows);
      }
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
          readinessEpoch: liveState.youtube_readiness_epoch,
          startedAt: now,
          endedAt: null,
          updatedAt: now,
          updatedBy: "developer",
          appearance: {
            saturation: 100,
            clarity: 100,
            updatedAt: null,
            updatedBy: null,
          },
          appearance: {
            saturation: 100,
            clarity: 100,
            updatedAt: null,
            updatedBy: null,
          },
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
          status: "unverified",
          verifiedAt: null,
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
  await operationsStore.heartbeatViewer(
    sessionId,
    activeViewerId,
    randomUUID(),
    "@Aster",
  );
  const snapshot = await operationsStore.getSnapshot(sessionId, {
    isAdmin: true,
  });
  assert.equal(snapshot.persistenceMode, "supabase");
  assert.equal(snapshot.businessSettings.mobileMoneyAccountName, "Daavi");
  assert.equal(snapshot.likeCount, 0);
  assert.deepEqual(
    snapshot.viewers.map(
      ({ rank, customerId, actorRole, displayName, likeCount }) => ({
        rank,
        customerId,
        actorRole,
        displayName,
        likeCount,
      }),
    ),
    [
      {
        rank: 1,
        customerId: activeViewerId,
        actorRole: "customer",
        displayName: "@Aster",
        likeCount: 0,
      },
    ],
  );
  assert.equal(Number.isNaN(Date.parse(snapshot.viewers[0].joinedAt)), false);
  assert.equal(Number.isNaN(Date.parse(snapshot.viewers[0].lastSeenAt)), false);
  assert.equal(snapshot.viewerCount, 1);
  const publicSnapshot = await operationsStore.getSnapshot(sessionId);
  assert.equal(publicSnapshot.viewers.length, 1);
  assert.equal("customerId" in publicSnapshot.viewers[0], false);
  assert.deepEqual(
    snapshot.reactions.map(({ authorName }) => authorName),
    ["@Earlier", "@Later"],
  );
  assert.deepEqual(snapshot.claims, []);
  assert.equal(JSON.stringify(snapshot).includes("server-only-test-key"), false);
  assert.equal(
    requests.some(
      ({ url, init }) =>
        url.pathname.endsWith("/live_reactions") &&
        url.searchParams.get("emoji") === "eq.❤️" &&
        init.headers.Range === "0-0",
    ),
    false,
    "live likes must not be counted from persisted reactions",
  );
  const requestCountBeforeLike = requests.length;
  const requestId = randomUUID();
  const liveLike = await operationsStore.recordLiveLike(
    sessionId,
    requestId,
    "@Aster",
    1,
    {
      actorRole: "customer",
      actorIdentity: activeViewerId,
      customerId: activeViewerId,
    },
  );
  assert.equal(liveLike.likeCount, 1);
  assert.equal(requests.length, requestCountBeforeLike + 1);
  const duplicateLiveLike = await operationsStore.recordLiveLike(
    sessionId,
    requestId,
    "@Aster",
    1,
    {
      actorRole: "customer",
      actorIdentity: activeViewerId,
      customerId: activeViewerId,
    },
  );
  assert.equal(duplicateLiveLike.likeCount, 1);
  assert.equal(requests.length, requestCountBeforeLike + 2);
  assert.equal(
    (await operationsStore.getSnapshot(sessionId, { isAdmin: true })).likeCount,
    1,
  );

  const createSnapshotMessages = (count) =>
    Array.from({ length: count }, (_, index) => ({
      id: randomUUID(),
      session_id: sessionId,
      customer_id: null,
      author_name: "Customer",
      actor_role: "customer",
      message: `Message ${index}`,
      created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
      removed_at: null,
      removed_by: null,
    }));
  snapshotMessages = createSnapshotMessages(100);
  const exactSnapshot = await operationsStore.getSnapshot(sessionId, {
    isAdmin: true,
  });
  assert.equal(exactSnapshot.messages.length, 100);
  assert.equal(exactSnapshot.hasOlderMessages, false);

  snapshotMessages = createSnapshotMessages(101);
  const overflowingSnapshot = await operationsStore.getSnapshot(sessionId, {
    isAdmin: true,
  });
  assert.equal(overflowingSnapshot.messages.length, 100);
  assert.equal(overflowingSnapshot.hasOlderMessages, true);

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
    readinessEpoch: liveState.youtube_readiness_epoch,
    startedAt: now,
    endedAt: null,
    updatedAt: now,
    updatedBy: "developer",
    appearance: {
      saturation: 100,
      clarity: 100,
      updatedAt: null,
      updatedBy: null,
    },
  });
  const savedConnection = await roomStore.getYouTubeConnection();
  assert.equal(savedConnection.status, "live");
  assert.equal(savedConnection.verifiedAt, now);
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
  assert.equal(connection.status, "unverified");
  assert.equal(connection.verifiedAt, null);
  assert.ok(
    requests.some((request) =>
      request.url.pathname.endsWith("/rpc/create_live_message"),
    ),
  );
});

test("Supabase comment creation sends the stable customer request ID to its RPC", async () => {
  const customerId = randomUUID();
  const requestId = randomUUID();
  let rpcBody;
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      assert.equal(
        new URL(input).pathname,
        "/rest/v1/rpc/create_live_message",
      );
      rpcBody = JSON.parse(init.body);
      return jsonResponse({
        message: {
          id: randomUUID(),
          sessionId,
          customerId,
          authorName: "@Aster",
          actorRole: "customer",
          message: "Hello",
          createdAt: now,
          removedAt: null,
        },
        claim: null,
      });
    },
  });

  await store.createMessage({
    sessionId,
    customerId,
    authorName: "@Aster",
    actorRole: "customer",
    message: "Hello",
    requestId,
  });
  assert.equal(rpcBody.p_request_id, requestId);
  assert.equal(rpcBody.p_customer_id, customerId);
});

test("comment idempotency migration adds a customer-scoped unique request key", async () => {
  const migration = await readFile(
    resolve(
      "supabase/migrations/20261208100000_live_message_idempotency.sql",
    ),
    "utf8",
  );
  assert.match(
    migration,
    /create unique index if not exists live_messages_customer_request_key_idx/i,
  );
  assert.match(
    migration,
    /on public\.live_messages \(session_id, customer_id, client_request_id\)/i,
  );
  assert.match(migration, /p_request_id uuid/i);
  assert.match(migration, /p_session_id is null/i);
  assert.match(migration, /p_author_name is null/i);
  assert.match(migration, /p_message is null/i);
  assert.match(migration, /on conflict \(session_id, customer_id, client_request_id\)/i);
  assert.match(
    migration,
    /revoke all on function public\.create_live_message/i,
  );
});

test("Supabase duplicate-comment lookup is scoped to session, customer and request", async () => {
  const customerId = randomUUID();
  const requestId = randomUUID();
  let lookup;
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      lookup = {
        path: url.pathname,
        search: Object.fromEntries(url.searchParams),
        method: init.method,
      };
      return jsonResponse([{ id: randomUUID() }]);
    },
  });

  assert.equal(
    await store.hasMessageRequest(sessionId, customerId, requestId),
    true,
  );
  assert.deepEqual(lookup, {
    path: "/rest/v1/live_messages",
    search: {
      session_id: `eq.${sessionId}`,
      customer_id: `eq.${customerId}`,
      client_request_id: `eq.${requestId}`,
      select: "id",
      limit: "1",
    },
    method: "GET",
  });
});

test("Supabase preview confirmation lookup is scoped to an authorized session and video", async () => {
  const confirmationSessionId = randomUUID();
  const videoId = "dQw4w9WgXcQ";
  let auditRows = [
    {
      actor_role: "business-owner",
      action: "live-session.preview-confirmed",
      resource_type: "live-session",
      details: {
        confirmationType: "playing-preview",
        sessionId: confirmationSessionId,
        videoId,
      },
    },
  ];
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      assert.equal(url.pathname, "/rest/v1/audit_logs");
      assert.equal(init.method, "GET");
      assert.equal(
        url.searchParams.get("details->>sessionId"),
        `eq.${confirmationSessionId}`,
      );
      assert.equal(url.searchParams.get("details->>videoId"), `eq.${videoId}`);
      assert.equal(
        url.searchParams.get("details->>confirmationType"),
        "eq.playing-preview",
      );
      return jsonResponse(auditRows);
    },
  });

  assert.equal(
    await store.hasLiveSessionPreviewConfirmation(
      confirmationSessionId,
      videoId,
    ),
    true,
  );
  auditRows = [
    {
      ...auditRows[0],
      actor_role: "customer",
    },
  ];
  assert.equal(
    await store.hasLiveSessionPreviewConfirmation(
      confirmationSessionId,
      videoId,
    ),
    false,
  );
});

test("Supabase reaction persistence sends the rose emoji to its RPC", async () => {
  const reactionId = randomUUID();
  const customerId = randomUUID();
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      assert.equal(new URL(input).pathname, "/rest/v1/rpc/create_live_reaction");
      assert.equal(JSON.parse(init.body).p_emoji, "🌹");
      return jsonResponse({
        id: reactionId,
        sessionId,
        customerId,
        authorName: "@Aster",
        actorRole: "customer",
        emoji: "🌹",
        createdAt: now,
      });
    },
  });

  const reaction = await store.createReaction({
    sessionId,
    customerId,
    authorName: "@Aster",
    actorRole: "customer",
    emoji: "🌹",
  });

  assert.deepEqual(reaction, {
    id: reactionId,
    sessionId,
    customerId,
    authorName: "@Aster",
    actorRole: "customer",
    emoji: "🌹",
    createdAt: now,
  });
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
    size: "M",
    colour: "Blue",
    notes: "Keep for pickup",
    created_at: now,
    updated_at: now,
    updated_by: "developer",
  };
  const rpcRequests = [];
  const fetchStub = async (input, options = {}) => {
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
    if (url.pathname.endsWith("/live_customer_moderation")) {
      return jsonResponse([]);
    }
    if (url.pathname.endsWith("/rpc/get_daavi_follow_state")) {
      return jsonResponse({ isFollowing: null, followerCount: 0 });
    }
    if (
      url.pathname.endsWith("/live_reactions") &&
      options.headers?.Range === "0-0"
    ) {
      return new Response("[]", {
        headers: {
          "content-range": "*/0",
          "content-type": "application/json",
        },
      });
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
      rpcRequests.push(JSON.parse(options.body));
      return jsonResponse({
        id: claimId,
        messageId: null,
        sessionId,
        customerId: null,
        tiktokName: "@AmaStyle",
        status: "labelled",
        garmentLabel: "Blue dress",
        size: "M",
        colour: "Blue",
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
  assert.equal(snapshot.claims[0].size, "M");
  assert.equal(snapshot.claims[0].colour, "Blue");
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
    size: "M",
    colour: "Blue",
    notes: "Keep for pickup",
    actorRole: "developer",
    actorIdentity: "websterdeveloper",
  });
  assert.equal(updated.messageId, null);
  assert.equal(updated.size, "M");
  assert.equal(updated.colour, "Blue");
  assert.deepEqual(rpcRequests[0], {
    p_claim_id: claimId,
    p_status: "labelled",
    p_garment_label: "Blue dress",
    p_size: "M",
    p_colour: "Blue",
    p_notes: "Keep for pickup",
    p_actor_role: "developer",
    p_actor_identity: "websterdeveloper",
  });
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

test("Supabase comment pages overfetch one row to determine whether older messages exist", async () => {
  const rows = Array.from({ length: 3 }, (_, index) => ({
    id: randomUUID(),
    session_id: sessionId,
    customer_id: null,
    author_name: "Customer",
    actor_role: "customer",
    message: `Message ${index}`,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    removed_at: null,
    removed_by: null,
  }));
  let availableRows = rows.slice(0, 2);
  const requestedLimits = [];
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      assert.equal(new URL(input).pathname.endsWith("/rpc/page_live_messages"), true);
      const { p_limit: limit } = JSON.parse(init.body);
      requestedLimits.push(limit);
      return jsonResponse(availableRows.slice(0, limit));
    },
  });

  const exactPage = await store.getMessagePage(sessionId, { limit: 2 });
  assert.equal(exactPage.messages.length, 2);
  assert.equal(exactPage.hasMore, false);

  availableRows = rows;
  const overflowingPage = await store.getMessagePage(sessionId, { limit: 2 });
  assert.equal(overflowingPage.messages.length, 2);
  assert.equal(overflowingPage.hasMore, true);
  assert.deepEqual(requestedLimits, [3, 3]);
});

test("Supabase comment pages probe for older rows at the maximum page size", async () => {
  const rows = Array.from({ length: 101 }, (_, index) => ({
    id: randomUUID(),
    session_id: sessionId,
    customer_id: null,
    author_name: "Customer",
    actor_role: "customer",
    message: `Message ${index}`,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    removed_at: null,
    removed_by: null,
  }));
  const requests = [];
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      assert.equal(new URL(input).pathname.endsWith("/rpc/page_live_messages"), true);
      const body = JSON.parse(init.body);
      requests.push(body);
      return jsonResponse(body.p_before_id ? [rows[0]] : rows.slice(1));
    },
  });

  const page = await store.getMessagePage(sessionId, { limit: 100 });

  assert.equal(page.messages.length, 100);
  assert.equal(page.hasMore, true);
  assert.deepEqual(
    requests.map((request) => request.p_limit),
    [100, 1],
  );
  assert.equal(requests[1].p_before_id, rows[1].id);

  requests.length = 0;
  const noOlderRowsStore = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (_input, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      return jsonResponse(body.p_before_id ? [] : rows.slice(1));
    },
  });
  const finalPage = await noOlderRowsStore.getMessagePage(sessionId, { limit: 100 });
  assert.equal(finalPage.hasMore, false);
  assert.equal(requests[1].p_limit, 1);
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

test("dashboard logout revocation is read from the persisted audit log", async () => {
  const directory = await mkdtemp(join(tmpdir(), "daavis-live-session-revocation-"));
  const filePath = resolve(directory, "operations.json");
  const revokedSessionId = randomUUID();
  const issuedAt = Math.floor(Date.now() / 1000) - 1;
  try {
    const store = new SharedLiveOperationsStore({ filePath });
    assert.equal(
      await store.isDashboardSessionRevoked(revokedSessionId, issuedAt),
      false,
    );
    await store.recordAudit(
      "business-owner",
      "demo-owner",
      "auth.logout",
      "dashboard-auth",
      { sessionId: revokedSessionId },
    );
    assert.equal(
      await store.isDashboardSessionRevoked(revokedSessionId, issuedAt),
      true,
    );
    assert.equal(await store.isDashboardSessionRevoked(randomUUID(), issuedAt), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Supabase dashboard revocation check reads only a matching logout event", async () => {
  const sessionId = randomUUID();
  const issuedAt = Math.floor(Date.now() / 1000) - 60;
  let requestUrl;
  let requestMethod;
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      requestUrl = new URL(input);
      requestMethod = init.method;
      return jsonResponse([{ id: randomUUID() }]);
    },
  });

  assert.equal(await store.isDashboardSessionRevoked(sessionId, issuedAt), true);
  assert.equal(requestMethod, "GET");
  assert.equal(requestUrl.pathname.endsWith("/audit_logs"), true);
  assert.equal(requestUrl.searchParams.get("action"), "eq.auth.logout");
  assert.equal(requestUrl.searchParams.get("resource_type"), "eq.dashboard-auth");
  assert.equal(requestUrl.searchParams.get("details->>sessionId"), `eq.${sessionId}`);
  assert.equal(
    requestUrl.searchParams.get("created_at"),
    `gte.${new Date(issuedAt * 1000).toISOString()}`,
  );
  assert.equal(requestUrl.searchParams.get("limit"), "1");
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
    p_limit: 51,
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

test("local pinned text replaces prior overlays and clears without deleting history", async () => {
  const directory = await mkdtemp(join(tmpdir(), "premium-collections-pinned-text-"));
  const filePath = resolve(directory, "operations.json");
  try {
    const store = new SharedLiveOperationsStore({ filePath });
    for (const message of ["Old pinned message", "Another old message"]) {
      await store.saveSessionOverlay(
        {
          id: null,
          sessionId,
          title: "",
          message,
          position: "bottom-center",
          isActive: true,
          isPinned: true,
          expiresAt: null,
        },
        "business-owner",
        "daavi",
      );
    }

    const saved = await store.setPinnedText(
      sessionId,
      "New pinned message",
      "developer",
      "websterdeveloper",
      "bottom-center",
      28,
    );
    assert.equal(saved.message, "New pinned message");
    const activeOverlays = (await store.getSnapshot(sessionId)).sessionOverlays;
    assert.equal(activeOverlays.length, 1);
    assert.equal(activeOverlays[0].message, "New pinned message");
    assert.equal(activeOverlays[0].position, "bottom-center");
    assert.equal(activeOverlays[0].textSize, 28);
    await assert.rejects(
      store.setPinnedText(
        sessionId,
        "Invalid position",
        "developer",
        "websterdeveloper",
        "middle",
      ),
      /Pinned text position is invalid/,
    );
    await assert.rejects(
      store.setPinnedText(
        sessionId,
        "Invalid text size",
        "developer",
        "websterdeveloper",
        "center",
        33,
      ),
      /Pinned text size must be between 14 and 32 pixels/,
    );

    await store.setPinnedText(sessionId, null, "developer", "websterdeveloper");
    const adminSnapshot = await store.getSnapshot(sessionId, { isAdmin: true });
    assert.equal(adminSnapshot.sessionOverlays.length, 3);
    assert.equal(
      adminSnapshot.sessionOverlays.some(
        (overlay) => overlay.isActive || overlay.isPinned,
      ),
      false,
    );
    assert.deepEqual((await store.getSnapshot(sessionId)).sessionOverlays, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("local viewer moderation is session-scoped, combines mute and block, and is admin-only", async () => {
  const directory = await mkdtemp(join(tmpdir(), "premium-collections-moderation-"));
  const filePath = resolve(directory, "operations.json");
  const customerId = randomUUID();
  const otherSessionId = randomUUID();
  try {
    const store = new SharedLiveOperationsStore({ filePath });
    const actor = {
      sessionId,
      customerId,
      customerName: "customer_name",
      actorRole: "business-owner",
      actorIdentity: "daavi",
    };
    const muted = await store.setCustomerModeration({
      ...actor,
      action: "mute",
      enabled: true,
      muteDurationMinutes: 5,
    });
    assert.equal(muted.isMuted, true);
    assert.equal(muted.isBlocked, false);
    assert.ok(Date.parse(muted.mutedUntil) > Date.now());
    await assert.rejects(
      store.setCustomerModeration({
        ...actor,
        action: "mute",
        enabled: true,
        muteDurationMinutes: 6,
      }),
      /customer moderation action is invalid/,
    );

    const blocked = await store.setCustomerModeration({
      ...actor,
      action: "block",
      enabled: true,
    });
    assert.equal(blocked.isMuted, true);
    assert.equal(blocked.isBlocked, true);
    await store.setCustomerModeration({
      ...actor,
      action: "mute",
      enabled: false,
    });

    const current = await store.getCustomerModeration(sessionId, customerId);
    assert.equal(current.isMuted, false);
    assert.equal(current.mutedUntil, null);
    assert.equal(current.isBlocked, true);
    assert.equal(
      (await store.getCustomerModeration(otherSessionId, customerId)).isBlocked,
      false,
    );
    await store.setCustomerModeration({
      ...actor,
      action: "mute",
      enabled: true,
      muteDurationMinutes: 5,
    });
    const savedState = JSON.parse(await readFile(filePath, "utf8"));
    savedState.customerModeration[0].mutedUntil = "2020-01-01T00:00:00.000Z";
    await writeFile(filePath, JSON.stringify(savedState), "utf8");
    assert.equal(
      (await store.getCustomerModeration(sessionId, customerId)).isMuted,
      false,
    );
    assert.deepEqual(
      (await store.getSnapshot(sessionId)).customerModeration,
      [],
    );
    const adminSnapshot = await store.getSnapshot(sessionId, { isAdmin: true });
    assert.equal(adminSnapshot.customerModeration.length, 1);
    assert.equal(adminSnapshot.customerModeration[0].customerName, "customer_name");
    assert.equal(adminSnapshot.customerModeration[0].isBlocked, true);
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

test("local viewer ranking deduplicates tabs and orders by accumulated likes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "live-viewer-ranking-"));
  const filePath = join(directory, "operations.json");
  const store = new SharedLiveOperationsStore({ filePath });
  const firstCustomerId = randomUUID();
  const secondCustomerId = randomUUID();
  const firstTabId = randomUUID();
  const secondTabId = randomUUID();
  const otherTabId = randomUUID();
  try {
    await store.heartbeatViewer(sessionId, firstCustomerId, firstTabId, "Aster");
    await store.heartbeatViewer(sessionId, firstCustomerId, secondTabId, "Aster");
    await store.heartbeatViewer(sessionId, secondCustomerId, otherTabId, "Kofi");
    await store.createReaction({
      sessionId,
      customerId: secondCustomerId,
      authorName: "Kofi",
      actorRole: "customer",
      emoji: "❤️",
    });
    await store.createReaction({
      sessionId,
      customerId: secondCustomerId,
      authorName: "Kofi",
      actorRole: "customer",
      emoji: "🌹",
    });

    await store.recordLiveLike(
      sessionId,
      randomUUID(),
      "Kofi",
      2,
      {
        actorRole: "customer",
        actorIdentity: secondCustomerId,
        customerId: secondCustomerId,
      },
    );
    const snapshot = await store.getSnapshot(sessionId);
    assert.equal(snapshot.viewerCount, 2);
    assert.deepEqual(
      snapshot.viewers.map(({ rank, displayName, likeCount }) => ({
        rank,
        displayName,
        likeCount,
      })),
      [
        { rank: 1, displayName: "Kofi", likeCount: 2 },
        { rank: 2, displayName: "Aster", likeCount: 0 },
      ],
    );
    assert.equal("customerId" in snapshot.viewers[0], false);
    const adminSnapshot = await store.getSnapshot(sessionId, { isAdmin: true });
    assert.deepEqual(
      adminSnapshot.viewers.map(({ customerId }) => customerId),
      [secondCustomerId, firstCustomerId],
    );

    assert.deepEqual(
      await store.leaveViewer(sessionId, firstCustomerId, firstTabId),
      { changed: false },
    );
    assert.deepEqual(
      await store.leaveViewer(sessionId, firstCustomerId, secondTabId),
      { changed: true },
    );
    assert.deepEqual(
      await store.leaveViewer(sessionId, firstCustomerId, secondTabId),
      { changed: false },
    );
    assert.equal((await store.getSnapshot(sessionId)).viewerCount, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("viewer presence and likes use Supabase RPCs when configured", async () => {
  const customerId = randomUUID();
  const clientId = randomUUID();
  const calls = [];
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      const body = JSON.parse(init.body);
      calls.push({ path: url.pathname, method: init.method, body });
      if (url.pathname.endsWith("/rpc/heartbeat_live_room_viewer")) {
        return jsonResponse({ changed: calls.length === 1 });
      }
      if (url.pathname.endsWith("/rpc/record_live_room_viewer_likes")) {
        return jsonResponse({
          likeCount: 2,
          actorLikeCount: 2,
          activityEvent: {
            id: body.p_request_id,
            sessionId: body.p_session_id,
            type: "like",
            displayName: body.p_display_name,
            createdAt: now,
            requestId: body.p_request_id,
          },
        });
      }
      if (url.pathname.endsWith("/rpc/leave_live_room_viewer")) {
        return jsonResponse({ changed: true });
      }
      if (url.pathname.endsWith("/rpc/heartbeat_live_room_dashboard_viewer")) {
        return jsonResponse({ changed: true });
      }
      if (url.pathname.endsWith("/rpc/leave_live_room_dashboard_viewer")) {
        return jsonResponse({ changed: true });
      }
      return new Response(null, { status: 404 });
    },
  });

  assert.deepEqual(
    await store.heartbeatViewer(sessionId, customerId, clientId, "Aster"),
    { changed: true },
  );
  assert.equal(await store.hasActiveViewerPresence(sessionId, customerId, clientId), true);
  assert.deepEqual(
    await store.heartbeatViewer(sessionId, customerId, clientId, "Aster"),
    { changed: false },
  );
  const requestId = randomUUID();
  const like = await store.recordLiveLike(sessionId, requestId, "Aster", 2, {
    actorRole: "customer",
    actorIdentity: customerId,
    customerId,
  });
  assert.equal(like.likeCount, 2);
  assert.deepEqual(calls[2].body, {
    p_session_id: sessionId,
    p_request_id: requestId,
    p_actor_role: "customer",
    p_actor_identity: customerId,
    p_customer_id: customerId,
    p_display_name: "Aster",
    p_count: 2,
  });
  assert.deepEqual(
    await store.leaveViewer(sessionId, customerId, clientId),
    { changed: true },
  );
  assert.equal(await store.hasActiveViewerPresence(sessionId, customerId, clientId), false);
  const dashboardClientId = randomUUID();
  assert.deepEqual(
    await store.heartbeatDashboardViewer(
      sessionId,
      "business-owner",
      "daavi",
      dashboardClientId,
      "Daavi",
    ),
    { changed: true },
  );
  assert.deepEqual(
    await store.leaveDashboardViewer(
      sessionId,
      "business-owner",
      "daavi",
      dashboardClientId,
    ),
    { changed: true },
  );
  assert.deepEqual(
    calls.map(({ path }) => path),
    [
      "/rest/v1/rpc/heartbeat_live_room_viewer",
      "/rest/v1/rpc/heartbeat_live_room_viewer",
      "/rest/v1/rpc/record_live_room_viewer_likes",
      "/rest/v1/rpc/leave_live_room_viewer",
      "/rest/v1/rpc/heartbeat_live_room_dashboard_viewer",
      "/rest/v1/rpc/leave_live_room_dashboard_viewer",
    ],
  );
});

test("persistent likes aggregate concurrent batches for 100 viewer identities", async () => {
  const liveSessionId = randomUUID();
  const activeViewers = new Map();
  const likeScores = new Map();
  const likeBatches = new Map();
  const displayNames = new Map();
  const likeRequests = [];
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      if (url.pathname.endsWith("/rpc/heartbeat_live_room_viewer")) {
        const body = JSON.parse(init.body);
        const hadPresence = activeViewers.has(body.p_customer_id);
        activeViewers.set(body.p_customer_id, {
          customerId: body.p_customer_id,
          clientId: body.p_client_id,
          joinedAt: now,
          lastSeenAt: now,
        });
        return jsonResponse({ changed: !hadPresence });
      }
      if (url.pathname.endsWith("/rpc/record_live_room_viewer_likes")) {
        const body = JSON.parse(init.body);
        likeRequests.push(body);
        const existing = likeBatches.get(body.p_request_id);
        const scoreKey = `${body.p_actor_role}:${body.p_actor_identity}`;
        if (existing) {
          assert.deepEqual(existing, {
            actorIdentity: body.p_actor_identity,
            actorRole: body.p_actor_role,
            count: body.p_count,
          });
        } else {
          likeScores.set(
            scoreKey,
            (likeScores.get(scoreKey) ?? 0) + body.p_count,
          );
          likeBatches.set(body.p_request_id, {
            actorIdentity: body.p_actor_identity,
            actorRole: body.p_actor_role,
            count: body.p_count,
          });
        }
        return jsonResponse({
          likeCount: [...likeScores.values()].reduce(
            (total, count) => total + count,
            0,
          ),
          actorLikeCount: likeScores.get(scoreKey),
          activityEvent: {
            id: body.p_request_id,
            sessionId: body.p_session_id,
            type: "like",
            displayName: body.p_display_name,
            createdAt: now,
            requestId: body.p_request_id,
          },
        });
      }
      if (url.pathname.endsWith("/rpc/get_live_room_summary")) {
        return jsonResponse({
          viewerCount: activeViewers.size,
          likeCount: [...likeScores.values()].reduce(
            (total, count) => total + count,
            0,
          ),
        });
      }
      if (url.pathname.endsWith("/rpc/get_live_room_viewers")) {
        const ranked = [...activeViewers.values()]
          .map((viewer) => ({
            ...viewer,
            actorRole: "customer",
            displayName: displayNames.get(viewer.customerId),
            likeCount:
              likeScores.get(`customer:${viewer.customerId}`) ?? 0,
          }))
          .sort(
            (left, right) =>
              right.likeCount - left.likeCount ||
              left.joinedAt.localeCompare(right.joinedAt) ||
              left.displayName.localeCompare(right.displayName),
          )
          .slice(0, 100)
          .map((viewer, index) => ({ ...viewer, rank: index + 1 }));
        return jsonResponse(ranked);
      }
      if (url.pathname.endsWith("/business_settings")) {
        return jsonResponse([{
          mobile_money_number: "",
          mobile_money_account_name: "",
          whatsapp_number: "",
          delivery_information: "",
          shopping_instructions: "",
          payment_instructions: "",
          updated_at: null,
          updated_by: null,
        }]);
      }
      if (url.pathname.endsWith("/rpc/get_daavi_follow_state")) {
        return jsonResponse({ isFollowing: null, followerCount: 0 });
      }
      if (url.pathname.endsWith("/live_reactions") &&
          init.headers.Range === "0-0") {
        return new Response("[]", {
          headers: {
            "content-range": "*/0",
            "content-type": "application/json",
          },
        });
      }
      if (
        url.pathname.endsWith("/business_announcements") ||
        url.pathname.endsWith("/live_session_overlays") ||
        url.pathname.endsWith("/live_messages") ||
        url.pathname.endsWith("/live_reactions")
      ) {
        return jsonResponse([]);
      }
      return new Response(null, { status: 404 });
    },
  });
  const viewers = Array.from({ length: 100 }, (_, index) => {
    const viewer = {
      customerId: randomUUID(),
      clientId: randomUUID(),
      requestId: randomUUID(),
      displayName: `@Viewer${String(index + 1).padStart(3, "0")}`,
    };
    displayNames.set(viewer.customerId, viewer.displayName);
    return viewer;
  });

  await Promise.all(
    viewers.map((viewer) =>
      store.heartbeatViewer(
        liveSessionId,
        viewer.customerId,
        viewer.clientId,
        viewer.displayName,
      ),
    ),
  );
  await Promise.all(
    viewers.map((viewer) =>
      store.recordLiveLike(
        liveSessionId,
        viewer.requestId,
        viewer.displayName,
        50,
        {
          actorRole: "customer",
          actorIdentity: viewer.customerId,
          customerId: viewer.customerId,
        },
      ),
    ),
  );
  const duplicate = await store.recordLiveLike(
    liveSessionId,
    viewers[0].requestId,
    viewers[0].displayName,
    50,
    {
      actorRole: "customer",
      actorIdentity: viewers[0].customerId,
      customerId: viewers[0].customerId,
    },
  );
  const snapshot = await store.getSnapshot(liveSessionId);

  assert.equal(likeRequests.length, 101);
  assert.equal(duplicate.likeCount, 5_000);
  assert.equal(snapshot.likeAggregationAvailable, true);
  assert.equal(snapshot.likeCount, 5_000);
  assert.equal(snapshot.viewerCount, 100);
  assert.equal(snapshot.viewers.length, 100);
  assert.ok(snapshot.viewers.every((viewer) => viewer.likeCount === 50));
  assert.equal(snapshot.viewers[0].rank, 1);
  assert.equal(snapshot.viewers[99].rank, 100);
  assert.ok(snapshot.viewers.every((viewer) => !("customerId" in viewer)));
});

test("unavailable like RPCs report a safe fallback without memory totals", async () => {
  const liveSessionId = randomUUID();
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      if (
        url.pathname.endsWith("/rpc/get_live_room_summary") ||
        url.pathname.endsWith("/rpc/get_live_room_viewers") ||
        url.pathname.endsWith("/rpc/record_live_room_viewer_likes")
      ) {
        return new Response(null, { status: 404 });
      }
      if (url.pathname.endsWith("/business_settings")) {
        return jsonResponse([{
          mobile_money_number: "",
          mobile_money_account_name: "",
          whatsapp_number: "",
          delivery_information: "",
          shopping_instructions: "",
          payment_instructions: "",
          updated_at: null,
          updated_by: null,
        }]);
      }
      if (url.pathname.endsWith("/rpc/get_daavi_follow_state")) {
        return jsonResponse({ isFollowing: null, followerCount: 0 });
      }
      if (url.pathname.endsWith("/live_reactions") &&
          init.headers.Range === "0-0") {
        return new Response("[]", {
          headers: {
            "content-range": "*/0",
            "content-type": "application/json",
          },
        });
      }
      return jsonResponse([]);
    },
  });

  const snapshot = await store.getSnapshot(liveSessionId);
  assert.equal(snapshot.likeAggregationAvailable, false);
  assert.equal(snapshot.likeCount, null);
  assert.equal(snapshot.viewerCount, null);
  assert.deepEqual(snapshot.viewers, []);
  await assert.rejects(
    store.recordLiveLike(
      liveSessionId,
      randomUUID(),
      "@Aster",
      1,
      {
        actorRole: "customer",
        actorIdentity: activeViewerId,
        customerId: activeViewerId,
      },
    ),
    {
      name: "LiveLikeAggregationUnavailableError",
      status: 503,
      code: "LIVE_LIKES_UNAVAILABLE",
      message: "Live likes are temporarily unavailable. Please try again.",
    },
  );
});

test("concurrent Supabase snapshots coalesce durable reads without sharing results", async () => {
  const sessionId = randomUUID();
  const requestCounts = new Map();
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input) => {
      const url = new URL(input);
      const path = url.pathname;
      const requestKey =
        path.endsWith("/live_reactions") && url.searchParams.has("emoji")
          ? `${path}?rose-count`
          : path;
      requestCounts.set(requestKey, (requestCounts.get(requestKey) ?? 0) + 1);
      if (path.endsWith("/business_settings")) {
        return jsonResponse([
          {
            mobile_money_number: "",
            mobile_money_account_name: "",
            whatsapp_number: "",
            delivery_information: "",
            shopping_instructions: "",
            payment_instructions: "",
            updated_at: null,
            updated_by: null,
          },
        ]);
      }
      if (path.endsWith("/live_reactions") && url.searchParams.has("emoji")) {
        return new Response("[]", {
          headers: {
            "content-range": "*/0",
            "content-type": "application/json",
          },
        });
      }
      if (path.endsWith("/live_reactions")) {
        return jsonResponse([]);
      }
      if (path.endsWith("/live_messages") ||
          path.endsWith("/business_announcements") ||
          path.endsWith("/live_session_overlays")) {
        return jsonResponse([]);
      }
      if (path.endsWith("/rpc/get_daavi_follow_state")) {
        return jsonResponse({ isFollowing: null, followerCount: 0 });
      }
      if (path.endsWith("/rpc/get_live_room_summary")) {
        return jsonResponse({ viewerCount: 0, likeCount: 0 });
      }
      if (path.endsWith("/rpc/get_live_room_viewers")) {
        return jsonResponse([]);
      }
      return new Response(null, { status: 404 });
    },
  });

  const snapshots = await Promise.all(
    Array.from({ length: 200 }, () => store.getSnapshot(sessionId)),
  );
  assert.equal(snapshots.length, 200);
  assert.equal(requestCounts.size, 9);
  assert.ok([...requestCounts.values()].every((count) => count === 1));
  snapshots[0].messages.push({ id: "request-local-mutation" });
  assert.equal(snapshots[1].messages.length, 0);
});

test("batched viewer likes rank ephemerally and deduplicate retries", async () => {
  const directory = await mkdtemp(join(tmpdir(), "live-batched-likes-"));
  const filePath = join(directory, "operations.json");
  const sessionId = randomUUID();
  const firstCustomerId = randomUUID();
  const secondCustomerId = randomUUID();
  const firstClientId = randomUUID();
  const secondClientId = randomUUID();
  const firstRequestId = randomUUID();
  const secondRequestId = randomUUID();
  try {
    const store = new SharedLiveOperationsStore({ filePath });
    await store.heartbeatViewer(
      sessionId,
      firstCustomerId,
      firstClientId,
      "@Aster",
    );
    await store.heartbeatViewer(
      sessionId,
      secondCustomerId,
      secondClientId,
      "@Bora",
    );
    const first = await store.recordLiveLike(
      sessionId,
      firstRequestId,
      "@Aster",
      8,
      {
        actorRole: "customer",
        actorIdentity: firstCustomerId,
        customerId: firstCustomerId,
      },
    );
    const duplicate = await store.recordLiveLike(
      sessionId,
      firstRequestId,
      "@Aster",
      8,
      {
        actorRole: "customer",
        actorIdentity: firstCustomerId,
        customerId: firstCustomerId,
      },
    );
    assert.equal(first.likeCount, 8);
    assert.equal(duplicate.likeCount, 8);
    await store.recordLiveLike(
      sessionId,
      secondRequestId,
      "@Bora",
      12,
      {
        actorRole: "customer",
        actorIdentity: secondCustomerId,
        customerId: secondCustomerId,
      },
    );
    const snapshot = await store.getSnapshot(sessionId);
    assert.equal(snapshot.likeCount, 20);
    assert.deepEqual(
      snapshot.viewers.map(({ displayName, likeCount }) => [
        displayName,
        likeCount,
      ]),
      [
        ["@Bora", 12],
        ["@Aster", 8],
      ],
      "the live ranking uses each current viewer's own accumulated likes",
    );
    await store.clearLiveActivity();
    assert.equal((await store.getSnapshot(sessionId)).likeCount, 0);
    assert.equal((await store.getSnapshot(sessionId)).viewerCount, 0);
    await assert.rejects(readFile(filePath), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("local comments and reactions retain history when new activity arrives", async () => {
  const directory = await mkdtemp(join(tmpdir(), "live-history-retention-"));
  const filePath = join(directory, "operations.json");
  const customerId = randomUUID();
  const firstMessageId = randomUUID();
  const firstReactionId = randomUUID();
  const initialMessages = Array.from({ length: 5_000 }, (_, index) => ({
    id: index === 0 ? firstMessageId : randomUUID(),
    sessionId,
    customerId,
    authorName: "@Viewer",
    actorRole: "customer",
    message: `Comment ${index}`,
    createdAt: new Date(1_700_000_000_000 + index * 1_000).toISOString(),
    removedAt: null,
    removedBy: null,
  }));
  const initialReactions = Array.from({ length: 5_000 }, (_, index) => ({
    id: index === 0 ? firstReactionId : randomUUID(),
    sessionId,
    customerId,
    authorName: "@Viewer",
    actorRole: "customer",
    emoji: "❤️",
    createdAt: new Date(1_700_000_000_000 + index * 1_000).toISOString(),
  }));

  try {
    await writeFile(
      filePath,
      JSON.stringify({
        messages: initialMessages,
        reactions: initialReactions,
        claims: [],
        announcements: [],
        auditLogs: [],
      }),
    );
    const store = new SharedLiveOperationsStore({ filePath });
    await store.createMessage({
      sessionId,
      customerId,
      authorName: "@Viewer",
      actorRole: "customer",
      message: "A new comment",
    });
    await store.createReaction({
      sessionId,
      customerId,
      authorName: "@Viewer",
      actorRole: "customer",
      emoji: "❤️",
    });

    const persisted = JSON.parse(await readFile(filePath, "utf8"));
    assert.equal(persisted.messages.length, 5_001);
    assert.equal(persisted.messages[0].id, firstMessageId);
    assert.equal(persisted.reactions.length, 5_001);
    assert.equal(persisted.reactions[0].id, firstReactionId);
    const reopenedSnapshot = await new SharedLiveOperationsStore({
      filePath,
    }).getSnapshot(sessionId);
    assert.equal(reopenedSnapshot.messages.length, 100);
    assert.equal(
      reopenedSnapshot.messages[reopenedSnapshot.messages.length - 1].message,
      "A new comment",
    );
    assert.equal(reopenedSnapshot.hasOlderMessages, true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("duplicate comment requests return the original comment without creating a second one", async () => {
  const directory = await mkdtemp(join(tmpdir(), "live-comment-dedup-"));
  const filePath = join(directory, "operations.json");
  const sessionId = randomUUID();
  const customerId = randomUUID();
  const requestId = randomUUID();
  try {
    const store = new SharedLiveOperationsStore({ filePath });
    const message = {
      sessionId,
      customerId,
      authorName: "@Aster",
      actorRole: "customer",
      actorIdentity: "@Aster",
      message: "Hello",
      requestId,
    };
    const first = await store.createMessage(message);
    const duplicate = await store.createMessage(message);
    assert.equal(duplicate.message.id, first.message.id);
    const snapshot = await store.getSnapshot(sessionId);
    assert.equal(snapshot.messages.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("local comment idempotency is customer-scoped and serialized across store instances", async () => {
  const directory = await mkdtemp(join(tmpdir(), "live-comment-cross-store-"));
  const filePath = join(directory, "operations.json");
  const firstStore = new SharedLiveOperationsStore({ filePath });
  const retryStore = new SharedLiveOperationsStore({ filePath });
  const customerId = randomUUID();
  const otherCustomerId = randomUUID();
  const requestId = randomUUID();
  const baseMessage = {
    sessionId,
    customerId,
    authorName: "@Aster",
    actorRole: "customer",
    message: "Hello",
    requestId,
  };
  try {
    const [first, retry] = await Promise.all([
      firstStore.createMessage(baseMessage),
      retryStore.createMessage(baseMessage),
    ]);
    assert.equal(retry.message.id, first.message.id);
    assert.equal(
      await firstStore.hasMessageRequest(sessionId, customerId, requestId),
      true,
    );
    assert.equal(
      await firstStore.hasMessageRequest(sessionId, otherCustomerId, requestId),
      false,
    );

    const otherCustomer = await retryStore.createMessage({
      ...baseMessage,
      customerId: otherCustomerId,
      authorName: "@Aster",
    });
    const separateIntent = await firstStore.createMessage({
      ...baseMessage,
      requestId: randomUUID(),
      message: "Hello again",
    });
    assert.notEqual(otherCustomer.message.id, first.message.id);
    assert.notEqual(separateIntent.message.id, first.message.id);
    assert.equal((await firstStore.getSnapshot(sessionId)).messages.length, 3);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("concurrent presence is process-local and never written to local JSON", async () => {
  const directory = await mkdtemp(join(tmpdir(), "live-operations-file-queue-"));
  const filePath = join(directory, "operations.json");
  const store = new SharedLiveOperationsStore({ filePath });
  const customerIds = Array.from({ length: 80 }, () => randomUUID());
  const clientIds = customerIds.map(() => randomUUID());
  try {
    await Promise.all([
      ...customerIds.map((customerId, index) =>
        store.heartbeatViewer(
          sessionId,
          customerId,
          clientIds[index],
          `@Viewer${index}`,
        ),
      ),
      ...Array.from({ length: 12 }, () =>
        store.getSnapshot(sessionId),
      ),
    ]);

    assert.equal((await store.getSnapshot(sessionId)).viewerCount, 80);

    await Promise.all(
      customerIds.slice(0, 25).map((customerId, index) =>
        store.leaveViewer(
          sessionId,
          customerId,
          clientIds[index],
        ),
      ),
    );
    assert.equal((await store.getSnapshot(sessionId)).viewerCount, 55);
    await assert.rejects(readFile(filePath), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("49 simultaneous viewer joins and leaves preserve unique counts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "live-viewer-concurrency-"));
  const filePath = join(directory, "operations.json");
  const concurrentSessionId = randomUUID();
  try {
    const store = new SharedLiveOperationsStore({ filePath });
    const customers = Array.from({ length: 49 }, () => ({
      customerId: randomUUID(),
      clientId: randomUUID(),
    }));

    await Promise.all(
      customers.map(({ customerId, clientId }, index) =>
        store.heartbeatViewer(
          concurrentSessionId,
          customerId,
          clientId,
          `@Concurrent${index + 1}`,
        ),
      ),
    );
    assert.equal(
      (await store.getSnapshot(concurrentSessionId)).viewerCount,
      49,
    );

    await Promise.all(
      customers.map(({ customerId, clientId }) =>
        store.leaveViewer(concurrentSessionId, customerId, clientId),
      ),
    );
    assert.equal(
      (await store.getSnapshot(concurrentSessionId)).viewerCount,
      0,
    );

    await Promise.all(
      customers.map(({ customerId, clientId }, index) =>
        index % 2 === 0
          ? store.heartbeatViewer(
              concurrentSessionId,
              customerId,
              clientId,
              `@Concurrent${index + 1}`,
            )
          : store.leaveViewer(concurrentSessionId, customerId, clientId),
      ),
    );
    assert.equal(
      (await store.getSnapshot(concurrentSessionId)).viewerCount,
      25,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("live-like counters are temporary, isolated by session, and separate from reactions", async () => {
  const directory = await mkdtemp(join(tmpdir(), "live-session-likes-"));
  const filePath = join(directory, "operations.json");
  const previousSessionId = randomUUID();
  const customerId = randomUUID();
  try {
    const store = new SharedLiveOperationsStore({ filePath });
    await store.recordLiveLike(previousSessionId, randomUUID(), "Aster");
    assert.equal((await store.getSnapshot(sessionId)).likeCount, 0);
    assert.equal((await store.getSnapshot(previousSessionId)).likeCount, 1);

    await store.createReaction({
      sessionId: previousSessionId,
      customerId,
      authorName: "Aster",
      actorRole: "customer",
      emoji: "❤️",
    });

    assert.equal((await store.getSnapshot(sessionId)).likeCount, 0);
    assert.equal((await store.getSnapshot(previousSessionId)).likeCount, 1);

    await store.createReaction({
      sessionId,
      customerId,
      authorName: "Aster",
      actorRole: "customer",
      emoji: "❤️",
    });
    assert.equal((await store.getSnapshot(sessionId)).likeCount, 0);
    await store.recordLiveLike(sessionId, randomUUID(), "Aster");
    assert.equal((await store.getSnapshot(sessionId)).likeCount, 1);
    await store.clearLiveActivity();
    assert.equal((await store.getSnapshot(sessionId)).likeCount, 0);
    assert.equal((await store.getSnapshot(previousSessionId)).likeCount, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("viewer presence expires after the 45-second heartbeat timeout", async () => {
  const directory = await mkdtemp(join(tmpdir(), "live-viewer-presence-expiry-"));
  const filePath = join(directory, "operations.json");
  const activeCustomerId = randomUUID();
  const activeClientId = randomUUID();

  try {
    const store = new SharedLiveOperationsStore({ filePath });
    await store.heartbeatViewer(sessionId, activeCustomerId, activeClientId, "@Active");
    const snapshot = await store.getSnapshot(sessionId);
    assert.equal(snapshot.viewerCount, 1);
    assert.deepEqual(snapshot.viewers.map(({ displayName }) => displayName), [
      "@Active",
    ]);
    assert.equal(
      await store.hasActiveViewerPresence(
        sessionId,
        activeCustomerId,
        activeClientId,
      ),
      true,
    );
    const originalNow = Date.now;
    Date.now = () => originalNow() + 46_000;
    try {
      assert.equal((await store.getSnapshot(sessionId)).viewerCount, 0);
      assert.equal(
        await store.hasActiveViewerPresence(
          sessionId,
          activeCustomerId,
          activeClientId,
        ),
        false,
      );
    } finally {
      Date.now = originalNow;
    }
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

test("Supabase pinned text and viewer moderation use privileged RPC contracts", async () => {
  const requests = [];
  const customerId = randomUUID();
  const overlayId = randomUUID();
  const fetchStub = async (input, init) => {
    const url = new URL(input);
    assert.equal(init.headers.apikey, "server-only-test-key");
    assert.equal(init.headers.Authorization, "Bearer server-only-test-key");
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ url, body });

    if (url.pathname.endsWith("/rpc/set_live_session_pinned_text")) {
      assert.deepEqual(body, {
        p_session_id: sessionId,
        p_message: "New stock is ready.",
        p_position: "bottom-center",
        p_text_size: 20,
        p_actor_role: "developer",
        p_actor_identity: "websterdeveloper",
      });
      return jsonResponse({
        overlay: {
          id: overlayId,
          sessionId,
          title: "",
          message: "New stock is ready.",
          position: "bottom-center",
          textSize: 20,
          isActive: true,
          isPinned: true,
          expiresAt: null,
          createdAt: now,
          updatedAt: now,
        },
      });
    }
    if (url.pathname.endsWith("/rpc/set_live_customer_moderation")) {
      assert.equal(body.p_session_id, sessionId);
      assert.equal(body.p_customer_id, customerId);
      assert.equal(body.p_customer_name, "@AmaStyle");
      assert.equal(body.p_actor_role, "business-owner");
      assert.equal(body.p_actor_identity, "daavi");
      if (body.p_action === "block") {
        assert.equal(body.p_enabled, true);
        assert.equal(body.p_mute_duration_minutes, null);
      } else {
        assert.equal(body.p_action, "mute");
        assert.equal(body.p_enabled, true);
        assert.equal(body.p_mute_duration_minutes, 15);
      }
      return jsonResponse({
        moderation: {
          sessionId,
          customerId,
          customerName: "@AmaStyle",
          isMuted: body.p_action === "mute",
          mutedUntil:
            body.p_action === "mute"
              ? new Date(Date.now() + 15 * 60_000).toISOString()
              : null,
          isBlocked: body.p_action === "block",
          updatedAt: now,
          updatedByRole: "business-owner",
          updatedByIdentity: "daavi",
        },
      });
    }
    if (url.pathname.endsWith("/live_customer_moderation")) {
      assert.equal(url.searchParams.get("session_id"), `eq.${sessionId}`);
      assert.equal(url.searchParams.get("customer_id"), `eq.${customerId}`);
      return jsonResponse([
        {
          session_id: sessionId,
          customer_id: customerId,
          customer_name: "@AmaStyle",
          is_muted: false,
          muted_until: null,
          is_blocked: true,
          updated_at: now,
          updated_by_role: "business-owner",
          updated_by_identity: "daavi",
        },
      ]);
    }
    return new Response(null, { status: 404 });
  };
  const store = new SharedLiveOperationsStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: fetchStub,
  });

  const overlay = await store.setPinnedText(
    sessionId,
    "New stock is ready.",
    "developer",
    "websterdeveloper",
    "bottom-center",
  );
  assert.equal(overlay.id, overlayId);
  const moderation = await store.setCustomerModeration({
    sessionId,
    customerId,
    customerName: "@AmaStyle",
    action: "block",
    enabled: true,
    actorRole: "business-owner",
    actorIdentity: "daavi",
  });
  assert.equal(moderation.isBlocked, true);
  const timedMute = await store.setCustomerModeration({
    sessionId,
    customerId,
    customerName: "@AmaStyle",
    action: "mute",
    enabled: true,
    muteDurationMinutes: 15,
    actorRole: "business-owner",
    actorIdentity: "daavi",
  });
  assert.equal(timedMute.isMuted, true);
  assert.ok(Date.parse(timedMute.mutedUntil) > Date.now());
  assert.equal(
    (await store.getCustomerModeration(sessionId, customerId)).customerName,
    "@AmaStyle",
  );
  assert.deepEqual(
    requests.map(({ url }) => url.pathname.split("/").pop()),
    [
      "set_live_session_pinned_text",
      "set_live_customer_moderation",
      "set_live_customer_moderation",
      "live_customer_moderation",
    ],
  );
});

function jsonResponse(value) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
