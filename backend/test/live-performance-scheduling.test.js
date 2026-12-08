import assert from "node:assert/strict";
import test from "node:test";
import { createCoalescedTaskScheduler } from "../../src/shared/coalescedTaskScheduler.js";
import { refreshOnForeground } from "../../src/shared/refreshOnForeground.js";
import { createYouTubeReadinessExpiryScheduler } from "../src/youtubeReadinessExpiryScheduler.js";

test("coalesced refresh scheduler collapses bursts and cancels pending work", () => {
  const timers = [];
  const clearedTimers = [];
  let taskRuns = 0;
  const scheduler = createCoalescedTaskScheduler(
    () => {
      taskRuns += 1;
    },
    {
      delayMs: 100,
      setTimeoutImpl: (callback, delayMs) => {
        const timer = { callback, delayMs };
        timers.push(timer);
        return timer;
      },
      clearTimeoutImpl: (timer) => clearedTimers.push(timer),
    },
  );

  scheduler.schedule();
  scheduler.schedule();
  scheduler.schedule();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delayMs, 100);
  timers[0].callback();
  assert.equal(taskRuns, 1);

  scheduler.schedule();
  scheduler.dispose();
  assert.deepEqual(clearedTimers, [timers[1]]);
  timers[1].callback();
  assert.equal(taskRuns, 1);
});

test("foreground refresh collapses focus, pageshow, and visibility bursts", () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const windowListeners = new Map();
  const documentListeners = new Map();
  const timers = [];
  let refreshes = 0;
  globalThis.window = {
    addEventListener: (type, listener) => windowListeners.set(type, listener),
    removeEventListener: (type, listener) => {
      if (windowListeners.get(type) === listener) windowListeners.delete(type);
    },
  };
  globalThis.document = {
    visibilityState: "visible",
    addEventListener: (type, listener) => documentListeners.set(type, listener),
    removeEventListener: (type, listener) => {
      if (documentListeners.get(type) === listener) {
        documentListeners.delete(type);
      }
    },
  };

  try {
    const stop = refreshOnForeground(
      () => {
        refreshes += 1;
      },
      {
        setTimeoutImpl: (callback) => {
          const timer = { callback };
          timers.push(timer);
          return timer;
        },
        clearTimeoutImpl: () => {},
      },
    );
    windowListeners.get("focus")();
    windowListeners.get("pageshow")();
    documentListeners.get("visibilitychange")();
    assert.equal(timers.length, 1);
    timers[0].callback();
    assert.equal(refreshes, 1);

    globalThis.document.visibilityState = "hidden";
    windowListeners.get("focus")();
    assert.equal(timers.length, 1);
    stop();
    assert.equal(windowListeners.size, 0);
    assert.equal(documentListeners.size, 0);
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

test("readiness expiry reconciliation replaces stale leases and retries valid ones", async () => {
  const timers = [];
  const clearedTimers = [];
  const expiries = [];
  const scheduler = createYouTubeReadinessExpiryScheduler(
    async (lease) => {
      expiries.push(lease);
      return expiries.length === 1;
    },
    {
      now: () => 1_000,
      setTimeoutImpl: (callback, delayMs) => {
        const timer = { callback, delayMs };
        timers.push(timer);
        return timer;
      },
      clearTimeoutImpl: (timer) => clearedTimers.push(timer),
    },
  );
  const firstLease = { videoId: "dQw4w9WgXcQ", readinessEpoch: 1 };
  const nextLease = { videoId: "dQw4w9WgXcQ", readinessEpoch: 2 };

  scheduler.schedule(firstLease, new Date(2_000).toISOString());
  scheduler.schedule(nextLease, new Date(3_000).toISOString());
  assert.equal(clearedTimers.length, 1);
  assert.equal(timers[1].delayMs, 3_000);
  await timers[1].callback();
  assert.deepEqual(expiries, [nextLease]);
  assert.equal(timers[2].delayMs, 5_000);
  await timers[2].callback();
  assert.deepEqual(expiries, [nextLease, nextLease]);
  scheduler.dispose();
});
