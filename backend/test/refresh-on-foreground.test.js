import assert from "node:assert/strict";
import { test } from "node:test";
import { refreshOnForeground } from "../../src/shared/refreshOnForeground.js";

test("coalesces visible foreground events and cleans up listeners", () => {
  const windowListeners = new Map();
  const documentListeners = new Map();
  const timers = [];
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  let visibilityState = "visible";
  let refreshCount = 0;
  globalThis.window = {
    addEventListener: (type, listener) => windowListeners.set(type, listener),
    removeEventListener: (type) => windowListeners.delete(type),
  };
  globalThis.document = {
    get visibilityState() {
      return visibilityState;
    },
    addEventListener: (type, listener) => documentListeners.set(type, listener),
    removeEventListener: (type) => documentListeners.delete(type),
  };

  try {
    const cleanup = refreshOnForeground(() => {
      refreshCount += 1;
    }, {
      setTimeoutImpl: (callback) => {
        const timer = { callback };
        timers.push(timer);
        return timer;
      },
      clearTimeoutImpl: () => {},
    });

    windowListeners.get("focus")();
    windowListeners.get("pageshow")();
    documentListeners.get("visibilitychange")();
    assert.equal(timers.length, 1);
    assert.equal(refreshCount, 0);
    timers[0].callback();
    assert.equal(refreshCount, 1);

    visibilityState = "hidden";
    windowListeners.get("focus")();
    assert.equal(refreshCount, 1);

    cleanup();
    assert.equal(windowListeners.size, 0);
    assert.equal(documentListeners.size, 0);
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});
