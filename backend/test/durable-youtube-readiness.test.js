import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { LiveRoomStore } from "../src/liveRoomStore.js";

test("buffering and paused reports remain observable readiness states", async () => {
  const directory = await mkdtemp(join(tmpdir(), "premium-readiness-buffering-"));
  const file = join(directory, "live-room.json");
  try {
    const store = new LiveRoomStore(file);
    await store.setYouTubeConnection(
      "dQw4w9WgXcQ",
      "business-owner",
      "demo-owner",
      "live",
    );
    const connection = await store.getYouTubeConnection();
    const readinessEpoch = (await store.getLiveSession()).readinessEpoch;
    for (const [sequence, status] of [
      [1, "buffering"],
      [2, "paused"],
      [3, "playing"],
    ]) {
      const reported = await store.reportYouTubeReadiness({
        videoId: connection.videoId,
        connectionGeneration: connection.connectionGeneration,
        readinessEpoch,
        reporterIdentity: "demo-owner",
        playerInstanceId: "00000000-0000-4000-8000-000000000099",
        sequence,
        status,
      });
      assert.equal(reported.accepted, true);
      assert.equal(
        await store.getYouTubeReadinessStatus(
          connection.videoId,
          connection.connectionGeneration,
          null,
        ),
        status,
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("durable readiness survives a store restart and rejects expiry", async () => {
  const directory = await mkdtemp(join(tmpdir(), "premium-readiness-"));
  const file = join(directory, "live-room.json");
  try {
    const first = new LiveRoomStore(file);
    await first.setYouTubeConnection(
      "dQw4w9WgXcQ",
      "business-owner",
      "demo-owner",
      "live",
    );
    const connection = await first.getYouTubeConnection();
    const result = await first.reportYouTubeReadiness({
      videoId: connection.videoId,
      connectionGeneration: connection.connectionGeneration,
      readinessEpoch: (await first.getLiveSession()).readinessEpoch,
      reporterIdentity: "demo-owner",
      playerInstanceId: "00000000-0000-4000-8000-000000000001",
      sequence: 1,
      status: "playing",
    });
    assert.equal(result.accepted, true);

    const restarted = new LiveRoomStore(file);
    assert.equal(
      await restarted.getYouTubeReadinessStatus(
        connection.videoId,
        connection.connectionGeneration,
      ),
      "playing",
    );

    await restarted.invalidateYouTubeReadiness(
      connection.videoId,
      connection.connectionGeneration,
    );
    assert.equal(
      await restarted.getYouTubeReadinessStatus(
        connection.videoId,
        connection.connectionGeneration,
      ),
      "unknown",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("readiness is generation-bound and session-start requires current playing state", async () => {
  const directory = await mkdtemp(join(tmpdir(), "premium-readiness-"));
  const file = join(directory, "live-room.json");
  try {
    const store = new LiveRoomStore(file);
    await store.setYouTubeConnection(
      "dQw4w9WgXcQ",
      "business-owner",
      "demo-owner",
      "live",
    );
    let connection = await store.getYouTubeConnection();

    await assert.rejects(
      store.reportYouTubeReadiness({
        videoId: connection.videoId,
        connectionGeneration: connection.connectionGeneration + 1,
        readinessEpoch: (await store.getLiveSession()).readinessEpoch,
        reporterIdentity: "demo-owner",
        playerInstanceId: "00000000-0000-4000-8000-000000000002",
        sequence: 1,
        status: "playing",
      }),
      /changed/,
    );

    await store.reportYouTubeReadiness({
      videoId: connection.videoId,
      connectionGeneration: connection.connectionGeneration,
      readinessEpoch: (await store.getLiveSession()).readinessEpoch,
      reporterIdentity: "demo-owner",
      playerInstanceId: "00000000-0000-4000-8000-000000000002",
      sequence: 1,
      status: "playing",
    });

    test("same-video reconnection advances generation and stale players are rejected", async () => {
      const directory = await mkdtemp(join(tmpdir(), "premium-readiness-reconnect-"));
      const file = join(directory, "live-room.json");
      try {
        const store = new LiveRoomStore(file);
        await store.setYouTubeConnection(
          "dQw4w9WgXcQ",
          "business-owner",
          "demo-owner",
          "live",
        );
        const first = await store.getYouTubeConnection();
        await store.reportYouTubeReadiness({
          videoId: first.videoId,
          connectionGeneration: first.connectionGeneration,
          readinessEpoch: (await store.getLiveSession()).readinessEpoch,
          reporterIdentity: "demo-owner",
          playerInstanceId: "00000000-0000-4000-8000-000000000010",
          sequence: 1,
          status: "playing",
        });

        await store.setYouTubeConnection(
          "dQw4w9WgXcQ",
          "business-owner",
          "demo-owner",
          "unverified",
        );
        const reconnected = await store.getYouTubeConnection();
        assert.ok(reconnected.connectionGeneration > first.connectionGeneration);
        await assert.rejects(
          store.reportYouTubeReadiness({
            videoId: reconnected.videoId,
            connectionGeneration: first.connectionGeneration,
            readinessEpoch: (await store.getLiveSession()).readinessEpoch,
            reporterIdentity: "demo-owner",
            playerInstanceId: "00000000-0000-4000-8000-000000000010",
            sequence: 2,
            status: "playing",
          }),
          /changed/,
        );
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });

    test("out-of-order readiness reports and concurrent player instances are rejected", async () => {
      const directory = await mkdtemp(join(tmpdir(), "premium-readiness-race-"));
      const file = join(directory, "live-room.json");
      try {
        const store = new LiveRoomStore(file);
        await store.setYouTubeConnection(
          "dQw4w9WgXcQ",
          "business-owner",
          "demo-owner",
          "live",
        );
        const connection = await store.getYouTubeConnection();
        const firstPlayer = "00000000-0000-4000-8000-000000000020";
        const secondPlayer = "00000000-0000-4000-8000-000000000021";

        await store.reportYouTubeReadiness({
          videoId: connection.videoId,
          connectionGeneration: connection.connectionGeneration,
          readinessEpoch: (await store.getLiveSession()).readinessEpoch,
          reporterIdentity: "demo-owner",
          playerInstanceId: firstPlayer,
          sequence: 3,
          status: "playing",
        });

        test("expired provider verification and migration dependencies fail closed", async () => {
          const directory = await mkdtemp(join(tmpdir(), "premium-provider-freshness-"));
          const file = join(directory, "live-room.json");
          try {
            const store = new LiveRoomStore(file);
            await store.setYouTubeConnection(
              "dQw4w9WgXcQ",
              "business-owner",
              "demo-owner",
              "live",
            );
            const connection = await store.getYouTubeConnection();
            const serialized = JSON.parse(await readFile(file, "utf8"));
            serialized.connection.verifiedAt =
              new Date(Date.now() - 6 * 60_000).toISOString();
            await writeFile(file, JSON.stringify(serialized), "utf8");
            await assert.rejects(
              store.reportYouTubeReadiness({
                videoId: connection.videoId,
                connectionGeneration: connection.connectionGeneration,
                readinessEpoch: (await store.getLiveSession()).readinessEpoch,
                reporterIdentity: "demo-owner",
                playerInstanceId: "00000000-0000-4000-8000-000000000030",
                sequence: 1,
                status: "playing",
              }),
              /changed/,
            );
            assert.equal(
              await store.getYouTubeReadinessStatus(
                connection.videoId,
                connection.connectionGeneration,
              ),
              "unknown",
            );

            const migration = await readFile(
              new URL(
                "../../supabase/migrations/20261206090000_durable_youtube_readiness.sql",
                import.meta.url,
              ),
              "utf8",
            );
            assert.doesNotMatch(
              migration,
              /session_paused|set_live_room_session_paused|isPaused/,
            );
            assert.match(migration, /youtube_connection_generation = v_state\.youtube_connection_generation \+ 1/);
            assert.match(migration, /revoke all on table public\.youtube_playback_readiness/);
            assert.match(migration, /interval '5 minutes'/);
          } finally {
            await rm(directory, { recursive: true, force: true });
          }
        });

        test("player ownership permits expired takeover and rejects active competitors", async () => {
          const directory = await mkdtemp(join(tmpdir(), "premium-readiness-owner-"));
          const file = join(directory, "live-room.json");
          try {
            const store = new LiveRoomStore(file);
            await store.setYouTubeConnection(
              "dQw4w9WgXcQ",
              "business-owner",
              "demo-owner",
              "live",
            );
            const connection = await store.getYouTubeConnection();
            const owner = "00000000-0000-4000-8000-000000000040";
            const competing = "00000000-0000-4000-8000-000000000041";

            await store.reportYouTubeReadiness({
              videoId: connection.videoId,
              connectionGeneration: connection.connectionGeneration,
              readinessEpoch: (await store.getLiveSession()).readinessEpoch,
              reporterIdentity: "demo-owner",
              playerInstanceId: owner,
              sequence: 1,
              status: "playing",
            });
            const active = await store.reportYouTubeReadiness({
              videoId: connection.videoId,
              connectionGeneration: connection.connectionGeneration,
              readinessEpoch: (await store.getLiveSession()).readinessEpoch,
              reporterIdentity: "demo-owner",
              playerInstanceId: competing,
              sequence: 1,
              status: "playing",
            });
            assert.equal(active.accepted, false);

            const serialized = JSON.parse(await readFile(file, "utf8"));
            serialized.readiness.expiresAt =
              new Date(Date.now() - 1_000).toISOString();
            await writeFile(file, JSON.stringify(serialized), "utf8");

            const takeover = await store.reportYouTubeReadiness({
              videoId: connection.videoId,
              connectionGeneration: connection.connectionGeneration,
              readinessEpoch: (await store.getLiveSession()).readinessEpoch,
              reporterIdentity: "demo-owner",
              playerInstanceId: competing,
              sequence: 1,
              status: "playing",
            });
            assert.equal(takeover.accepted, true);

            const staleOwner = await store.reportYouTubeReadiness({
              videoId: connection.videoId,
              connectionGeneration: connection.connectionGeneration,
              readinessEpoch: (await store.getLiveSession()).readinessEpoch,
              reporterIdentity: "demo-owner",
              playerInstanceId: owner,
              sequence: 2,
              status: "playing",
            });
            assert.equal(staleOwner.accepted, false);

            const migration = await readFile(
              new URL(
                "../../supabase/migrations/20261206090000_durable_youtube_readiness.sql",
                import.meta.url,
              ),
              "utf8",
            );
            assert.match(migration, /p_is_live is null/);
            assert.match(migration, /p_connection_generation is null/);
            assert.match(migration, /v_assigned_owner/);
            assert.match(migration, /expires_at > v_now/);
          } finally {
            await rm(directory, { recursive: true, force: true });
          }
        });
        const stale = await store.reportYouTubeReadiness({
          videoId: connection.videoId,
          connectionGeneration: connection.connectionGeneration,
          readinessEpoch: (await store.getLiveSession()).readinessEpoch,
          reporterIdentity: "demo-owner",
          playerInstanceId: firstPlayer,
          sequence: 2,
          status: "playing",
        });
        assert.equal(stale.accepted, false);

        const concurrent = await store.reportYouTubeReadiness({
          videoId: connection.videoId,
          connectionGeneration: connection.connectionGeneration,
          readinessEpoch: (await store.getLiveSession()).readinessEpoch,
          reporterIdentity: "demo-owner",
          playerInstanceId: secondPlayer,
          sequence: 1,
          status: "playing",
        });
        assert.equal(concurrent.accepted, false);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });

    const started = await store.setLiveSession(
      true,
      "business-owner",
      connection.videoId,
      "demo-owner",
      connection.connectionGeneration,
    );
    assert.equal(started.changed, true);
    assert.equal(started.session.status, "live");

    await store.setYouTubeConnection(
      "abcdefghijk",
      "business-owner",
      "demo-owner",
      "unverified",
    );
    connection = await store.getYouTubeConnection();
    assert.equal(
      await store.getYouTubeReadinessStatus(
        "dQw4w9WgXcQ",
        1,
        started.session.sessionId,
      ),
      "unknown",
    );
    assert.ok(connection.connectionGeneration >= 2);

    await store.setLiveSession(
      false,
      "business-owner",
      connection.videoId,
      "demo-owner",
      connection.connectionGeneration,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
