import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { LiveRoomStore } from "../src/liveRoomStore.js";

test("stream appearance persists one shared live-session setting and resets", async () => {
  const directory = await mkdtemp(join(tmpdir(), "premium-stream-appearance-"));
  const file = join(directory, "live-room.json");
  try {
    const store = new LiveRoomStore(file);
    assert.deepEqual(await store.getStreamAppearance(), {
      saturation: 100,
      clarity: 100,
      updatedAt: null,
      updatedBy: null,
    });

    const changed = await store.setStreamAppearance(
      135,
      112,
      "business-owner",
      "demo-owner",
    );
    assert.equal(changed.changed, true);
    assert.equal(changed.appearance.saturation, 135);
    assert.equal(changed.appearance.clarity, 112);
    assert.equal(changed.session.appearance.saturation, 135);

    const restarted = new LiveRoomStore(file);
    assert.deepEqual(
      {
        saturation: (await restarted.getStreamAppearance()).saturation,
        clarity: (await restarted.getStreamAppearance()).clarity,
      },
      { saturation: 135, clarity: 112 },
    );

    const reset = await restarted.setStreamAppearance(
      100,
      100,
      "business-owner",
      "demo-owner",
    );
    assert.equal(reset.changed, true);
    assert.deepEqual(
      {
        saturation: reset.appearance.saturation,
        clarity: reset.appearance.clarity,
      },
      { saturation: 100, clarity: 100 },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("stream appearance rejects values outside supported sliders", async () => {
  const directory = await mkdtemp(join(tmpdir(), "premium-stream-validation-"));
  const file = join(directory, "live-room.json");
  try {
    const store = new LiveRoomStore(file);
    await assert.rejects(
      store.setStreamAppearance(
        49,
        100,
        "business-owner",
        "demo-owner",
      ),
      /invalid/,
    );
    await assert.rejects(
      store.setStreamAppearance(
        100,
        151,
        "business-owner",
        "demo-owner",
      ),
      /invalid/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("appearance candidate migration adds the expected additive columns and RPC", async () => {
  const migration = await readFile(
    new URL(
      "../../supabase/migrations/20261210140000_stream_appearance.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /stream_saturation integer/);
  assert.match(migration, /stream_clarity integer/);
  assert.match(migration, /set_live_room_stream_appearance/);
  assert.doesNotMatch(migration, /session_paused|set_live_room_session_paused/i);
});
