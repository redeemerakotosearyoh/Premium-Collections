import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { finalizeServiceWorkerBuild } from "../../scripts/finalize-sw-build.js";
import {
  beginPwaUpdateDeferral,
  isPwaUpdateDeferred,
} from "../../src/features/pwa/pwaUpdateDeferral.js";

const workerSource = await readFile(
  new URL("../../public/sw.js", import.meta.url),
  "utf8",
);

test("finalizes the worker with the version metadata build ID", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "daavis-pwa-build-"));
  try {
    await writeFile(
      resolve(directory, "version.json"),
      JSON.stringify({ buildId: "release-42" }),
    );
    await writeFile(
      resolve(directory, "sw.js"),
      'const BUILD_ID = "__BUILD_ID__";',
    );

    assert.equal(await finalizeServiceWorkerBuild(directory), "release-42");
    assert.equal(
      await readFile(resolve(directory, "sw.js"), "utf8"),
      'const BUILD_ID = "release-42";',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects missing or invalid shared build metadata", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "daavis-pwa-invalid-"));
  try {
    await writeFile(
      resolve(directory, "version.json"),
      JSON.stringify({ buildId: "invalid build id" }),
    );
    await writeFile(resolve(directory, "sw.js"), 'const BUILD_ID = "__BUILD_ID__";');

    await assert.rejects(
      finalizeServiceWorkerBuild(directory),
      /build ID is missing or invalid/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("preserves the prior shell cache when a new worker install fails", async () => {
  const harness = createServiceWorkerHarness({ failInstall: true });
  await harness.caches.open("daavis-live-shell-previous");
  const installEvent = createExtendableEvent();

  harness.listeners.get("install")(installEvent);

  await assert.rejects(installEvent.promise, /precache failed/);
  assert.deepEqual(await harness.caches.keys(), [
    "daavis-live-shell-previous",
  ]);
});

test("activation removes only obsolete application shell caches", async () => {
  const harness = createServiceWorkerHarness();
  await harness.caches.open("daavis-live-shell-previous");
  await harness.caches.open("daavis-live-shell-__BUILD_ID__");
  await harness.caches.open("unrelated-user-data");
  const activateEvent = createExtendableEvent();

  harness.listeners.get("activate")(activateEvent);
  await activateEvent.promise;

  assert.deepEqual(await harness.caches.keys(), [
    "daavis-live-shell-__BUILD_ID__",
    "unrelated-user-data",
  ]);
});

test("does not intercept version checks, API data, or video/range requests", () => {
  const harness = createServiceWorkerHarness();
  const fetchHandler = harness.listeners.get("fetch");
  const requests = [
    makeRequest("/version.json"),
    makeRequest("/api/live-room/messages"),
    makeRequest("/broadcast/live.m3u8"),
    makeRequest("/assets/video.mp4", { destination: "video" }),
    makeRequest("/assets/app.js", { range: "bytes=0-10" }),
  ];

  for (const request of requests) {
    let responseWasSet = false;
    fetchHandler({
      request,
      respondWith() {
        responseWasSet = true;
      },
    });
    assert.equal(responseWasSet, false, `${request.url} should go to the network`);
  }
});

test("requires every open client to be safe before activating an update", async () => {
  let hasActiveSession = true;
  const clientMessages = [];
  const client = {
    postMessage(message, ports = []) {
      clientMessages.push(message.type);
      if (message.type === "CHECK_LIVE_SESSION_BEFORE_UPDATE") {
        ports[0]?.postMessage({ active: hasActiveSession });
      }
    },
  };
  const harness = createServiceWorkerHarness({ windows: [client] });
  const messageHandler = harness.listeners.get("message");
  const activationEvent = createExtendableEvent({
    data: { type: "ACTIVATE_UPDATE" },
  });

  messageHandler(activationEvent);
  await activationEvent.promise;
  assert.equal(harness.skipWaitingCount(), 0);
  assert.ok(clientMessages.includes("UPDATE_DEFERRED"));

  hasActiveSession = false;
  const safetyChangedEvent = createExtendableEvent({
    data: { type: "UPDATE_SAFETY_CHANGED" },
  });
  messageHandler(safetyChangedEvent);
  await safetyChangedEvent.promise;

  assert.equal(harness.skipWaitingCount(), 1);
  assert.ok(clientMessages.includes("UPDATE_ACTIVATING"));
});

test("automatically activates after a client reports a safe transition", async () => {
  const client = {
    postMessage(message, ports = []) {
      if (message.type === "CHECK_LIVE_SESSION_BEFORE_UPDATE") {
        ports[0]?.postMessage({ active: false });
      }
    },
  };
  const harness = createServiceWorkerHarness({ windows: [client] });
  const safetyChangedEvent = createExtendableEvent({
    data: { type: "UPDATE_SAFETY_CHANGED" },
  });

  harness.listeners.get("message")(safetyChangedEvent);
  await safetyChangedEvent.promise;

  assert.equal(harness.skipWaitingCount(), 1);
});

test("reports the worker build ID to the active application", () => {
  const harness = createServiceWorkerHarness();
  let response;

  harness.listeners.get("message")({
    data: { type: "GET_BUILD_ID" },
    ports: [{ postMessage: (value) => { response = value; } }],
  });

  assert.equal(response.buildId, "__BUILD_ID__");
});

test("notification clicks navigate an open app to the notification destination", async () => {
  let navigatedTo;
  let focused = false;
  const client = {
    url: "https://example.test/",
    async navigate(url) {
      navigatedTo = url;
      return {
        async focus() {
          focused = true;
        },
      };
    },
  };
  const harness = createServiceWorkerHarness({ windows: [client] });
  const clickEvent = createExtendableEvent({
    notification: {
      data: { url: "https://example.test/live/abcDEF_1234?sessionId=42" },
      close() {},
    },
  });

  harness.listeners.get("notificationclick")(clickEvent);
  await clickEvent.promise;

  assert.equal(
    navigatedTo,
    "https://example.test/live/abcDEF_1234?sessionId=42",
  );
  assert.equal(focused, true);
  assert.deepEqual(harness.openedWindows(), []);
});

test("notification clicks open the destination if an existing client cannot navigate", async () => {
  let focused = false;
  const client = {
    url: "https://example.test/",
    async navigate() {
      throw new Error("client is no longer available");
    },
    async focus() {
      focused = true;
    },
  };
  const harness = createServiceWorkerHarness({ windows: [client] });
  const clickEvent = createExtendableEvent({
    notification: {
      data: { url: "https://example.test/live/abcDEF_1234" },
      close() {},
    },
  });

  harness.listeners.get("notificationclick")(clickEvent);
  await clickEvent.promise;

  assert.deepEqual(harness.openedWindows(), [
    "https://example.test/live/abcDEF_1234",
  ]);
  assert.equal(focused, false);
});

test("push events show the supplied same-origin live invitation details", async () => {
  const harness = createServiceWorkerHarness();
  const pushEvent = createExtendableEvent({
    data: {
      json: () => ({
        title: "We're live on Premium Collections!",
        body: "Tap to join the live shopping session.",
        tag: "daavis-live-session-42",
        data: {
          sessionId: "session-42",
          url: "https://example.test/live/abcDEF_1234?sessionId=session-42",
        },
      }),
    },
  });

  harness.listeners.get("push")(pushEvent);
  await pushEvent.promise;

  assert.deepEqual(JSON.parse(JSON.stringify(harness.shownNotifications())), [
    {
      title: "We're live on Premium Collections!",
      options: {
        body: "Tap to join the live shopping session.",
        icon: "/icons/daavis-live-christmas-192.png",
        badge: "/icons/daavis-live-christmas-192.png",
        tag: "daavis-live-session-42",
        renotify: false,
        data: {
          sessionId: "session-42",
          url: "https://example.test/live/abcDEF_1234?sessionId=session-42",
        },
      },
    },
  ]);
});

test("push events replace cross-origin destinations with the app origin", async () => {
  const harness = createServiceWorkerHarness();
  const pushEvent = createExtendableEvent({
    data: {
      json: () => ({
        data: {
          sessionId: "session-42",
          url: "https://attacker.example/live/abcDEF_1234",
        },
      }),
    },
  });

  harness.listeners.get("push")(pushEvent);
  await pushEvent.promise;

  assert.equal(
    harness.shownNotifications()[0].options.data.url,
    "https://example.test/",
  );
});

test("keeps overlapping in-flight actions deferred until all have finished", () => {
  const releaseFirst = beginPwaUpdateDeferral("test-action");
  const releaseSecond = beginPwaUpdateDeferral("test-action");

  assert.equal(isPwaUpdateDeferred(), true);
  releaseFirst();
  assert.equal(isPwaUpdateDeferred(), true);
  releaseSecond();
  assert.equal(isPwaUpdateDeferred(), false);
  releaseSecond();
  assert.equal(isPwaUpdateDeferred(), false);
});

function createServiceWorkerHarness({ failInstall = false, windows = [] } = {}) {
  const listeners = new Map();
  const cacheEntries = new Map();
  const openedWindows = [];
  const shownNotifications = [];
  let skipWaitingCount = 0;
  const origin = "https://example.test";

  function createCache(name) {
    const entries = new Map();
    cacheEntries.set(name, entries);
    return {
      async addAll(urls) {
        if (failInstall) {
          throw new Error("precache failed");
        }
        for (const url of urls) {
          entries.set(new URL(url, origin).pathname, new Response("cached"));
        }
      },
      async match(url) {
        return entries.get(new URL(url, origin).pathname)?.clone() ?? null;
      },
      async put(url, response) {
        entries.set(new URL(url, origin).pathname, response.clone());
      },
    };
  }

  const caches = {
    async open(name) {
      return cacheEntries.has(name)
        ? {
            addAll: createCacheMethods(name).addAll,
            match: createCacheMethods(name).match,
            put: createCacheMethods(name).put,
          }
        : createCache(name);
    },
    async keys() {
      return [...cacheEntries.keys()];
    },
    async delete(name) {
      return cacheEntries.delete(name);
    },
    async match(url) {
      for (const name of cacheEntries.keys()) {
        const response = await createCacheMethods(name).match(url);
        if (response) {
          return response;
        }
      }
      return null;
    },
  };

  function createCacheMethods(name) {
    const entries = cacheEntries.get(name);
    return {
      async addAll(urls) {
        if (failInstall) {
          throw new Error("precache failed");
        }
        for (const url of urls) {
          entries.set(new URL(url, origin).pathname, new Response("cached"));
        }
      },
      async match(url) {
        return entries.get(new URL(url, origin).pathname)?.clone() ?? null;
      },
      async put(url, response) {
        entries.set(new URL(url, origin).pathname, response.clone());
      },
    };
  }

  class TestMessageChannel {
    constructor() {
      this.port1 = { onmessage: null, close() {} };
      this.port2 = {
        close() {},
        postMessage: (data) => this.port1.onmessage?.({ data }),
      };
    }
  }

  const self = {
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    clients: {
      async claim() {},
      async matchAll() {
        return windows;
      },
      async openWindow(url) {
        openedWindows.push(url);
        return null;
      },
    },
    location: { origin },
    registration: {
      async showNotification(title, options) {
        shownNotifications.push({ title, options });
      },
    },
    async skipWaiting() {
      skipWaitingCount += 1;
    },
  };

  vm.runInNewContext(workerSource, {
    MessageChannel: TestMessageChannel,
    Response,
    URL,
    caches,
    clearTimeout,
    console,
    fetch: async (url) => {
      if (url === "/") {
        return new Response(
          '<script src="/assets/app.js"></script><link href="/assets/app.css">',
        );
      }
      return new Response("asset");
    },
    setTimeout,
    self,
  });

  return {
    caches,
    listeners,
    openedWindows: () => openedWindows,
    shownNotifications: () => shownNotifications,
    skipWaitingCount: () => skipWaitingCount,
  };
}

function createExtendableEvent(properties = {}) {
  return {
    ...properties,
    promise: undefined,
    waitUntil(promise) {
      this.promise = promise;
    },
  };
}

function makeRequest(
  path,
  {
    destination = "",
    range = null,
    mode = "cors",
  } = {},
) {
  const headers = new Headers();
  if (range) {
    headers.set("range", range);
  }
  return {
    destination,
    headers,
    method: "GET",
    mode,
    url: `https://example.test${path}`,
  };
}
