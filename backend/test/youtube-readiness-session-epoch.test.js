import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { LiveRoomStore } from "../src/liveRoomStore.js";
import { SupabaseLiveRoomStore } from "../src/supabaseLiveRoomStore.js";

const videoId = "dQw4w9WgXcQ";
const ownerIdentity = "epoch-test-owner";
const firstPlayerId = "00000000-0000-4000-8000-000000000101";
const secondPlayerId = "00000000-0000-4000-8000-000000000102";

async function withLiveStore(run) {
  const directory = await mkdtemp(join(tmpdir(), "premium-readiness-epoch-"));
  try {
    const store = new LiveRoomStore(join(directory, "live-room.json"));
    await store.setYouTubeConnection(
      videoId,
      "business-owner",
      ownerIdentity,
      "live",
    );
    const connection = await store.getYouTubeConnection();
    return await run(store, connection);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function report(store, connection, playerInstanceId, sequence, readinessEpoch) {
  return store.reportYouTubeReadiness({
    videoId: connection.videoId,
    connectionGeneration: connection.connectionGeneration,
    readinessEpoch,
    reporterIdentity: ownerIdentity,
    playerInstanceId,
    sequence,
    status: "playing",
  });
}

test("ended and previous-session players cannot authorize a later session", async () => {
  await withLiveStore(async (store, connection) => {
    const firstEpoch = (await store.getLiveSession()).readinessEpoch;
    assert.equal(
      (await report(store, connection, firstPlayerId, 1, firstEpoch)).accepted,
      true,
    );

    const firstStart = await store.setLiveSession(
      true,
      "business-owner",
      videoId,
      ownerIdentity,
      connection.connectionGeneration,
    );
    const previousSessionId = firstStart.session.sessionId;
    await store.setLiveSession(
      false,
      "business-owner",
      null,
      ownerIdentity,
      connection.connectionGeneration,
    );

    const nextEpoch = (await store.getLiveSession()).readinessEpoch;
    assert.ok(nextEpoch > firstEpoch);
    assert.equal(
      (await report(store, connection, firstPlayerId, 2, firstEpoch)).accepted,
      false,
    );
    assert.equal(
      await store.getYouTubeReadinessStatus(
        videoId,
        connection.connectionGeneration,
        null,
      ),
      "unknown",
    );

    assert.equal(
      (await report(store, connection, secondPlayerId, 1, nextEpoch)).accepted,
      true,
    );
    const secondStart = await store.setLiveSession(
      true,
      "business-owner",
      videoId,
      ownerIdentity,
      connection.connectionGeneration,
    );
    assert.notEqual(secondStart.session.sessionId, previousSessionId);
    assert.equal(
      await store.getYouTubeReadinessStatus(
        videoId,
        connection.connectionGeneration,
        previousSessionId,
      ),
      "unknown",
    );
    assert.equal(
      await store.getYouTubeReadinessStatus(
        videoId,
        connection.connectionGeneration,
        null,
      ),
      "unknown",
    );
    assert.equal(
      await store.getYouTubeReadinessStatus(
        videoId,
        connection.connectionGeneration,
        secondStart.session.sessionId,
      ),
      "playing",
    );
    assert.equal(
      (await report(store, connection, firstPlayerId, 3, firstEpoch)).accepted,
      false,
    );
  });
});

test("an end request cannot close a different live-session epoch", async () => {
  await withLiveStore(async (store, connection) => {
    const readinessEpoch = (await store.getLiveSession()).readinessEpoch;
    await report(store, connection, firstPlayerId, 1, readinessEpoch);
    const started = await store.setLiveSession(
      true,
      "business-owner",
      videoId,
      ownerIdentity,
      connection.connectionGeneration,
    );

    const staleEnd = await store.setLiveSession(
      false,
      "business-owner",
      null,
      ownerIdentity,
      connection.connectionGeneration,
      "00000000-0000-4000-8000-000000000099",
    );
    assert.equal(staleEnd.stale, true);
    assert.equal(staleEnd.changed, false);
    assert.equal(staleEnd.session.status, "live");
    assert.equal(staleEnd.session.sessionId, started.session.sessionId);

    const ended = await store.setLiveSession(
      false,
      "business-owner",
      null,
      ownerIdentity,
      connection.connectionGeneration,
      started.session.sessionId,
    );
    assert.equal(ended.changed, true);
    assert.equal(ended.session.status, "offline");
    assert.equal(ended.session.sessionId, started.session.sessionId);
  });
});

test("same-video reconnection advances generation and rejects stale reports", async () => {
  await withLiveStore(async (store, previousConnection) => {
    const previousEpoch = (await store.getLiveSession()).readinessEpoch;
    assert.equal(
      (await report(store, previousConnection, firstPlayerId, 1, previousEpoch))
        .accepted,
      true,
    );

    await store.setYouTubeConnection(
      videoId,
      "business-owner",
      ownerIdentity,
      "live",
    );
    const currentConnection = await store.getYouTubeConnection();
    const currentEpoch = (await store.getLiveSession()).readinessEpoch;
    assert.ok(
      currentConnection.connectionGeneration >
        previousConnection.connectionGeneration,
    );
    assert.ok(currentEpoch > previousEpoch);
    assert.equal(
      (
        await report(
          store,
          previousConnection,
          firstPlayerId,
          2,
          previousEpoch,
        )
      ).accepted,
      false,
    );
  });
});

test("concurrent player reports serialize ownership and reject duplicate sequences", async () => {
  await withLiveStore(async (store, connection) => {
    const epoch = (await store.getLiveSession()).readinessEpoch;
    const results = await Promise.all([
      report(store, connection, firstPlayerId, 1, epoch),
      report(store, connection, secondPlayerId, 1, epoch),
    ]);
    assert.equal(results.filter((result) => result.accepted).length, 1);
    assert.equal(results.filter((result) => !result.accepted).length, 1);

    const ownerId = results[0].accepted ? firstPlayerId : secondPlayerId;
    assert.equal(
      (await report(store, connection, ownerId, 1, epoch)).accepted,
      false,
    );
    assert.equal(
      (await report(store, connection, ownerId, 2, epoch)).accepted,
      true,
    );
    assert.equal(
      (await report(store, connection, ownerId, 2, epoch)).accepted,
      false,
    );
  });
});

test("report/start and heartbeat/end races preserve exact session binding", async () => {
  await withLiveStore(async (store, connection) => {
    const epoch = (await store.getLiveSession()).readinessEpoch;
    const reportPromise = report(store, connection, firstPlayerId, 1, epoch);
    const startPromise = store.setLiveSession(
      true,
      "business-owner",
      videoId,
      ownerIdentity,
      connection.connectionGeneration,
    );
    const [reported, started] = await Promise.all([reportPromise, startPromise]);
    assert.equal(reported.accepted, true);
    assert.equal(started.changed, true);
    assert.equal(
      await store.getYouTubeReadinessStatus(
        videoId,
        connection.connectionGeneration,
        started.session.sessionId,
      ),
      "playing",
    );

    const heartbeatPromise = report(
      store,
      connection,
      firstPlayerId,
      2,
      epoch,
    );
    const endPromise = store.setLiveSession(
      false,
      "business-owner",
      null,
      ownerIdentity,
      connection.connectionGeneration,
    );
    const [heartbeat, ended] = await Promise.all([heartbeatPromise, endPromise]);
    assert.equal(heartbeat.accepted, true);
    assert.equal(ended.changed, true);
    assert.equal(
      (await report(store, connection, firstPlayerId, 3, epoch)).accepted,
      false,
    );
    assert.equal(
      await store.getYouTubeReadinessStatus(
        videoId,
        connection.connectionGeneration,
        started.session.sessionId,
      ),
      "unknown",
    );
  });
});

test("session epoch SQL contract is locally asserted, not PostgreSQL-executed", async () => {
  const migration = await readFile(
    new URL(
      "../../supabase/migrations/20261207090000_youtube_readiness_session_epoch.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /add column if not exists youtube_readiness_epoch/);
  assert.match(migration, /add column if not exists readiness_epoch/);
  assert.match(migration, /p_readiness_epoch bigint/);
  assert.match(migration, /v_state\.youtube_readiness_epoch is distinct from p_readiness_epoch/);
  assert.match(migration, /readiness_epoch = v_state\.youtube_readiness_epoch/);
  assert.match(migration, /session_id = p_session_id/);
  assert.match(migration, /youtube_readiness_epoch = youtube_readiness_epoch \+ 1/);
  assert.match(migration, /r\.playback_status in \('ready', 'playing'\)/);
  assert.match(migration, /playback_status in \('ready', 'playing'\)/);
  assert.doesNotMatch(
    migration,
    /session_paused|set_live_room_session_paused|isPaused/,
  );
  assert.match(migration, /for update/);
  assert.match(migration, /grant execute on function public\.report_live_room_youtube_readiness/);
  assert.match(migration, /set search_path = pg_catalog, public, pg_temp/);
});

test("Supabase readiness RPC receives the exact epoch parameter (mocked HTTP)", async () => {
  let requestBody;
  const store = new SupabaseLiveRoomStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    fetchImpl: async (input, init) => {
      assert.equal(
        new URL(input).pathname,
        "/rest/v1/rpc/report_live_room_youtube_readiness",
      );
      requestBody = JSON.parse(init.body);
      return Response.json({ accepted: false, status: "unknown" });
    },
  });

  const result = await store.reportYouTubeReadiness({
    videoId,
    connectionGeneration: 7,
    readinessEpoch: 12,
    reporterIdentity: ownerIdentity,
    playerInstanceId: firstPlayerId,
    sequence: 3,
    status: "playing",
  });

  assert.equal(result.accepted, false);
  assert.deepEqual(requestBody, {
    p_video_id: videoId,
    p_connection_generation: 7,
    p_readiness_epoch: 12,
    p_reporter_identity: ownerIdentity,
    p_player_instance_id: firstPlayerId,
    p_report_sequence: 3,
    p_playback_status: "playing",
  });
});
