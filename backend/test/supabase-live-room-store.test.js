import assert from "node:assert/strict";
import test from "node:test";
import { SupabaseLiveRoomStore } from "../src/supabaseLiveRoomStore.js";

test("concurrent live-session reads share one Supabase request", async () => {
  const sessionId = "f3000000-0000-4000-8000-000000000003";
  const now = "2026-12-01T10:00:00.000Z";
  const row = {
    youtube_video_id: "abcdefghijk",
    youtube_connection_generation: 1,
    youtube_readiness_epoch: 2,
    youtube_status: "live",
    youtube_verified_at: now,
    youtube_updated_at: now,
    youtube_updated_by: "business-owner",
    youtube_updated_by_identity: "demo-owner",
    session_id: sessionId,
    session_video_id: "abcdefghijk",
    session_status: "live",
    session_started_at: now,
    session_ended_at: null,
    session_updated_at: now,
    session_updated_by: "business-owner",
    session_updated_by_identity: "demo-owner",
  };
  let releaseRequest;
  const requestGate = new Promise((resolve) => {
    releaseRequest = resolve;
  });
  let requestCount = 0;
  const store = new SupabaseLiveRoomStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "test-server-only-key",
    fetchImpl: async () => {
      requestCount += 1;
      await requestGate;
      return new Response(JSON.stringify([row]), {
        headers: { "content-type": "application/json" },
      });
    },
  });

  const readPromises = Array.from({ length: 200 }, () => store.getLiveSession());
  assert.equal(requestCount, 1);
  releaseRequest();
  const sessions = await Promise.all(readPromises);
  assert.equal(sessions.length, 200);
  assert.equal(sessions[0].sessionId, sessionId);
  sessions[0].status = "ended";
  assert.equal(sessions[1].status, "live");
});

test("Supabase ends only the expected app session through its conditional RPC", async () => {
  const expectedSessionId = "f3000000-0000-4000-8000-000000000003";
  const requests = [];
  const session = {
    sessionId: expectedSessionId,
    videoId: "abcdefghijk",
    status: "live",
    readinessEpoch: 2,
    entryVerification: "youtube-confirmed",
    playbackStatus: "playing",
    playbackReady: true,
    startedAt: "2026-12-01T10:00:00.000Z",
    endedAt: null,
    updatedAt: "2026-12-01T10:00:00.000Z",
    updatedBy: "business-owner",
    updatedByIdentity: "demo-owner",
  };
  const store = new SupabaseLiveRoomStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "test-server-only-key",
    fetchImpl: async (input, init) => {
      requests.push({
        path: new URL(input).pathname,
        body: JSON.parse(init.body),
      });
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ session, changed: false, stale: true }),
      };
    },
  });

  const result = await store.setLiveSession(
    false,
    "business-owner",
    null,
    "demo-owner",
    1,
    expectedSessionId,
  );

  assert.equal(
    requests[0].path.endsWith("/rpc/end_live_room_session_if_current"),
    true,
  );
  assert.deepEqual(requests[0].body, {
    p_expected_session_id: expectedSessionId,
    p_actor_role: "business-owner",
    p_actor_identity: "demo-owner",
    p_connection_generation: 1,
  });
  assert.equal(result.stale, true);
  assert.equal(result.changed, false);
  assert.equal(result.session.status, "live");
});

test("Supabase saves a link before applying upcoming and unverified results", async () => {
  const requests = [];
  const store = new SupabaseLiveRoomStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "test-server-only-key",
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      const body = JSON.parse(init.body);
      requests.push({ path: url.pathname, body });
      const isVerification = url.pathname.endsWith(
        "/rpc/set_live_room_youtube_verification",
      );
      const connection = isVerification
        ? {
            videoId: body.p_video_id,
            status: body.p_status,
            verifiedAt: null,
            updatedAt: "2026-12-01T10:00:00.000Z",
            updatedBy: body.p_actor_role,
            updatedByIdentity: body.p_actor_identity,
          }
        : {
            videoId: body.p_video_id,
            status: "unverified",
            verifiedAt: null,
            updatedAt: "2026-12-01T09:59:59.000Z",
            updatedBy: body.p_actor_role,
            updatedByIdentity: body.p_actor_identity,
          };

      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ connection }),
      };
    },
  });

  const connection = await store.setYouTubeConnection(
    "abcdefghijk",
    "business-owner",
    "demo-owner",
    "upcoming",
  );

  assert.equal(connection.status, "upcoming");
  assert.equal(requests.length, 2);
  assert.match(requests[0].path, /rpc\/set_live_room_youtube$/);
  assert.match(
    requests[1].path,
    /rpc\/set_live_room_youtube_verification$/,
  );
  assert.equal(requests[1].body.p_video_id, "abcdefghijk");
  assert.equal(requests[1].body.p_status, "upcoming");

  const unverified = await store.setYouTubeConnection(
    "abcdefghijk",
    "business-owner",
    "demo-owner",
    "unverified",
  );
  assert.equal(unverified.status, "unverified");
  assert.equal(requests.length, 3);
  assert.match(requests[2].path, /rpc\/set_live_room_youtube$/);
});

test("Supabase recovers the saved YouTube connection from live-room state", async () => {
  const row = {
    room_key: "daavi",
    youtube_video_id: null,
    youtube_status: "unverified",
    youtube_verified_at: null,
    youtube_updated_at: null,
    youtube_updated_by: null,
    youtube_updated_by_identity: null,
    session_id: null,
    session_video_id: null,
    session_status: "offline",
    session_started_at: null,
    session_ended_at: null,
    session_updated_at: null,
    session_updated_by: null,
    session_updated_by_identity: null,
  };
  const requests = [];
  const store = new SupabaseLiveRoomStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "test-server-only-key",
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      requests.push({ url, init });
      if (init.method === "GET") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify([row]),
        };
      }

      const body = JSON.parse(init.body);
      Object.assign(row, {
        youtube_video_id: body.p_video_id,
        youtube_status: url.pathname.endsWith(
          "/rpc/set_live_room_youtube_verification",
        )
          ? body.p_status
          : "unverified",
        youtube_verified_at:
          body.p_status === "live"
            ? "2026-12-01T10:00:00.000Z"
            : null,
        youtube_updated_at: "2026-12-01T10:00:00.000Z",
        youtube_updated_by: body.p_actor_role,
        youtube_updated_by_identity: body.p_actor_identity,
      });
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            connection: {
              videoId: row.youtube_video_id,
              status: row.youtube_status,
              verifiedAt: row.youtube_verified_at,
              updatedAt: row.youtube_updated_at,
              updatedBy: row.youtube_updated_by,
              updatedByIdentity: row.youtube_updated_by_identity,
            },
          }),
      };
    },
  });

  const saved = await store.setYouTubeConnection(
    "dQw4w9WgXcQ",
    "business-owner",
    "demo-owner",
    "unverified",
  );
  const recovered = await store.getYouTubeConnection();

  assert.equal(saved.videoId, "dQw4w9WgXcQ");
  assert.equal(recovered.videoId, "dQw4w9WgXcQ");
  assert.equal(recovered.status, "unverified");
  assert.equal(requests[0].url.pathname.endsWith("/rpc/set_live_room_youtube"), true);
  assert.equal(requests[1].url.pathname.endsWith("/live_room_state"), true);
  assert.equal(requests[1].url.searchParams.get("room_key"), "eq.daavi");
});

test("Supabase retains stale provider verification only for the matching active session", async () => {
  const row = {
    room_key: "daavi",
    youtube_video_id: "dQw4w9WgXcQ",
    youtube_status: "live",
    youtube_verified_at: "2020-01-01T00:00:00.000Z",
    youtube_updated_at: "2020-01-01T00:00:00.000Z",
    youtube_updated_by: "business-owner",
    session_id: "session-current",
    session_video_id: "dQw4w9WgXcQ",
    session_status: "live",
    session_started_at: "2020-01-01T00:00:00.000Z",
    session_ended_at: null,
    session_updated_at: "2020-01-01T00:00:00.000Z",
    session_updated_by: "business-owner",
    session_updated_by_identity: "demo-owner",
  };
  const store = new SupabaseLiveRoomStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "test-server-only-key",
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify([row]),
    }),
  });

  assert.equal((await store.getYouTubeConnection()).status, "live");
  row.session_status = "offline";
  assert.equal((await store.getYouTubeConnection()).status, "unverified");
});

test("Supabase rechecks the existing video without replacing the connection", async () => {
  let requestPath;
  let requestBody;
  const store = new SupabaseLiveRoomStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "test-server-only-key",
    fetchImpl: async (input, init) => {
      requestPath = new URL(input).pathname;
      requestBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            connection: {
              videoId: requestBody.p_video_id,
              status: requestBody.p_status,
              verifiedAt: null,
              updatedAt: "2026-12-01T10:00:00.000Z",
              updatedBy: requestBody.p_actor_role,
              updatedByIdentity: requestBody.p_actor_identity,
            },
          }),
      };
    },
  });

  const connection = await store.setYouTubeConnectionVerification(
    "abcdefghijk",
    "developer",
    "websterdeveloper",
    "ended",
  );

  assert.equal(connection.videoId, "abcdefghijk");
  assert.equal(connection.status, "ended");
  assert.match(requestPath, /rpc\/set_live_room_youtube_verification$/);
  assert.equal(requestBody.p_video_id, "abcdefghijk");
  assert.equal(requestBody.p_status, "ended");
});

test("Supabase session reads do not depend on the legacy playback-pause column", async () => {
  const row = {
    room_key: "daavi",
    youtube_video_id: "dQw4w9WgXcQ",
    youtube_readiness_epoch: 4,
    youtube_status: "live",
    youtube_verified_at: "2026-12-01T10:00:00.000Z",
    youtube_updated_at: "2026-12-01T10:00:00.000Z",
    youtube_updated_by: "business-owner",
    youtube_updated_by_identity: "demo-owner",
    session_id: "00000000-0000-4000-8000-000000000001",
    session_video_id: "dQw4w9WgXcQ",
    session_status: "live",
    session_started_at: "2026-12-01T10:00:00.000Z",
    session_ended_at: null,
    session_updated_at: "2026-12-01T10:01:00.000Z",
    session_updated_by: "business-owner",
    session_updated_by_identity: "demo-owner",
  };
  const requests = [];
  const store = new SupabaseLiveRoomStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "test-server-only-key",
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      requests.push({
        path: url.pathname,
        select: url.searchParams.get("select"),
        init,
      });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify([row]),
      };
    },
  });

  const current = await store.getLiveSession();
  assert.equal(current.status, "live");
  assert.equal("isPaused" in current, false);
  assert.equal(current.readinessEpoch, row.youtube_readiness_epoch);
  assert.equal(requests.length, 1);
  assert.match(requests[0].path, /live_room_state$/);
  assert.equal(requests[0].select.includes("session_paused"), false);
});
