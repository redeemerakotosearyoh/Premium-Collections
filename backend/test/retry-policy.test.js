import assert from "node:assert/strict";
import test from "node:test";
import {
  createBackoffPoller,
  getBackoffDelayMs,
  isRetryableHttpStatus,
  parseRetryAfterMs,
} from "../../src/shared/retryPolicy.js";

test("Retry-After accepts seconds and HTTP dates", () => {
  const now = Date.parse("2026-02-01T12:00:00.000Z");
  assert.equal(parseRetryAfterMs("3", now), 3_000);
  assert.equal(
    parseRetryAfterMs("Sun, 01 Feb 2026 12:00:05 GMT", now),
    5_000,
  );
  assert.equal(parseRetryAfterMs("invalid", now), null);
});

test("backoff applies bounded jitter and honors Retry-After", () => {
  assert.equal(
    getBackoffDelayMs(2, {
      baseDelayMs: 1_000,
      maxDelayMs: 4_000,
      random: () => 0,
    }),
    2_000,
  );
  assert.equal(
    getBackoffDelayMs(8, {
      baseDelayMs: 1_000,
      maxDelayMs: 4_000,
      random: () => 1,
    }),
    4_000,
  );
  assert.equal(
    getBackoffDelayMs(8, {
      baseDelayMs: 1_000,
      maxDelayMs: 4_000,
      retryAfterMs: 6_000,
      random: () => 1,
    }),
    6_000,
  );
});

test("only transient HTTP responses are retried", () => {
  assert.equal(isRetryableHttpStatus(null), true);
  assert.equal(isRetryableHttpStatus(429), true);
  assert.equal(isRetryableHttpStatus(503), true);
  assert.equal(isRetryableHttpStatus(400), false);
  assert.equal(isRetryableHttpStatus(404), false);
});

test("backoff poller serializes reads and stops on permanent responses", async () => {
  const timers = [];
  const results = [
    { success: false, retryable: true, retryAfterMs: 3_000 },
    { success: false, retryable: false },
  ];
  let polls = 0;
  const poller = createBackoffPoller(
    async () => {
      polls += 1;
      return results.shift();
    },
    {
      baseDelayMs: 1_000,
      maxDelayMs: 1_000,
      random: () => 0,
      setTimeoutImpl(callback, delay) {
        timers.push({ callback, delay, cleared: false });
        return timers.length;
      },
      clearTimeoutImpl(id) {
        timers[id - 1].cleared = true;
      },
    },
  );

  poller.start();
  poller.start();
  await Promise.resolve();
  assert.equal(polls, 1);
  assert.equal(timers[0].delay, 3_000);

  timers[0].callback();
  await Promise.resolve();
  assert.equal(polls, 2);
  assert.equal(timers.length, 1);
});

test("backoff poller reports callback exceptions and stops", async () => {
  const errors = [];
  let scheduledTimers = 0;
  const poller = createBackoffPoller(
    async () => {
      throw new Error("poll failed");
    },
    {
      onError: (error) => errors.push(error),
      setTimeoutImpl() {
        scheduledTimers += 1;
        return scheduledTimers;
      },
    },
  );

  poller.start();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(errors.length, 1);
  assert.equal(scheduledTimers, 0);
  assert.equal(errors[0].message, "poll failed");
});
