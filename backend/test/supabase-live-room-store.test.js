import assert from "node:assert/strict";
import test from "node:test";
import { SupabaseLiveRoomStore } from "../src/supabaseLiveRoomStore.js";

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

test("Supabase reads and updates the shared Premium Collections pause state", async () => {
  const row = {
    room_key: "daavi",
    youtube_video_id: "dQw4w9WgXcQ",
    youtube_status: "live",
    youtube_verified_at: "2026-12-01T10:00:00.000Z",
    youtube_updated_at: "2026-12-01T10:00:00.000Z",
    youtube_updated_by: "business-owner",
    youtube_updated_by_identity: "demo-owner",
    session_id: "00000000-0000-4000-8000-000000000001",
    session_video_id: "dQw4w9WgXcQ",
    session_status: "live",
    session_paused: true,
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
      requests.push({ path: url.pathname, init });
      if (init.method === "GET") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify([row]),
        };
      }

      const body = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            changed: true,
            session: {
              sessionId: row.session_id,
              videoId: row.session_video_id,
              status: "live",
              isPaused: body.p_is_paused,
              startedAt: row.session_started_at,
              endedAt: null,
              updatedAt: "2026-12-01T10:02:00.000Z",
              updatedBy: body.p_actor_role,
              updatedByIdentity: body.p_actor_identity,
            },
          }),
      };
    },
  });

  const current = await store.getLiveSession();
  assert.equal(current.isPaused, true);

  const resumed = await store.setLiveSessionPaused(
    false,
    "developer",
    "websterdeveloper",
  );
  assert.equal(resumed.changed, true);
  assert.equal(resumed.session.isPaused, false);
  assert.equal(resumed.session.sessionId, row.session_id);
  assert.match(requests[0].path, /live_room_state$/);
  assert.match(requests[1].path, /rpc\/set_live_room_session_paused$/);
  assert.deepEqual(JSON.parse(requests[1].init.body), {
    p_is_paused: false,
    p_actor_role: "developer",
    p_actor_identity: "websterdeveloper",
  });
});
