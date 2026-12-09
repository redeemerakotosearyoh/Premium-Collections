const CACHE_PREFIX = "daavis-live-shell-";
const BUILD_ID = "__BUILD_ID__";
const CACHE_NAME = `${CACHE_PREFIX}${BUILD_ID}`;
const PRECACHE_URLS = [
  "/",
  "/manifest.webmanifest",
  "/icons/daavis-live-christmas-192.png",
  "/icons/daavis-live-christmas-512.png",
  "/icons/daavis-live-maskable-christmas-192.png",
  "/icons/daavis-live-maskable-christmas-512.png",
  "/icons/apple-touch-christmas.png",
  "/icons/favicon-christmas-32.png",
  "/icons/favicon-christmas-16.png",
  "/icons/favicon-christmas.ico",
];
let updateActivationRequested = false;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.addAll(PRECACHE_URLS);

        const shellResponse = await fetch("/");
        if (!shellResponse.ok) {
          throw new Error(`Unable to precache the application shell: ${shellResponse.status}`);
        }

        const shellHtml = await shellResponse.clone().text();
        const assetUrls = [
          ...shellHtml.matchAll(/(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g),
        ]
          .map((match) => match[1])
          .filter((url) => url && url.startsWith("/") && !url.startsWith("//"));

        await cache.put("/", shellResponse);
        await cache.addAll([...new Set(assetUrls)]);

        const imageUrls = [];
        for (const assetUrl of assetUrls.filter((url) => url.endsWith(".js"))) {
          const script = await cache.match(assetUrl);
          if (script) {
            const scriptText = await script.text();
            imageUrls.push(
              ...[...scriptText.matchAll(/\/assets\/[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|svg)/g)]
                .map((match) => match[0]),
            );
          }
        }
        await cache.addAll([...new Set(imageUrls)]);
      } catch (error) {
        await caches.delete(CACHE_NAME);
        throw error;
      }
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (
    event.data?.type === "ACTIVATE_UPDATE" ||
    event.data?.type === "CHECK_UPDATE_SAFETY" ||
    event.data?.type === "UPDATE_SAFETY_CHANGED"
  ) {
    updateActivationRequested = true;
    event.waitUntil(activateWhenClientsAreSafe());
  } else if (event.data?.type === "GET_BUILD_ID") {
    event.ports[0]?.postMessage({ buildId: BUILD_ID });
  }
});

self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let payload = {};
      try {
        payload = event.data?.json() ?? {};
      } catch {
        payload = { body: event.data?.text() ?? "" };
      }

      const sessionId = typeof payload.data?.sessionId === "string"
        ? payload.data.sessionId
        : "";
      const url = typeof payload.data?.url === "string"
        ? new URL(payload.data.url, self.location.origin)
        : new URL("/", self.location.origin);
      if (url.origin !== self.location.origin) {
        url.href = self.location.origin;
      }

      await self.registration.showNotification(
        typeof payload.title === "string" ? payload.title : "Premium Collections",
        {
          body: typeof payload.body === "string" ? payload.body : "",
          icon: typeof payload.icon === "string"
            ? payload.icon
            : "/icons/daavis-live-christmas-192.png",
          badge: typeof payload.badge === "string"
            ? payload.badge
            : "/icons/daavis-live-christmas-192.png",
          tag: typeof payload.tag === "string"
            ? payload.tag
            : `daavis-live-${sessionId || "notification"}`,
          renotify: false,
          data: { sessionId, url: url.href },
        },
      );
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const notificationData = event.notification.data ?? {};
      const targetUrl = new URL(
        typeof notificationData.url === "string"
          ? notificationData.url
          : "/",
        self.location.origin,
      );
      if (targetUrl.origin !== self.location.origin) {
        targetUrl.href = self.location.origin;
      }

      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const existingWindow = windows[0];
      if (existingWindow) {
        try {
          const navigatedWindow = existingWindow.url === targetUrl.href
            ? existingWindow
            : await existingWindow.navigate(targetUrl.href);
          if (navigatedWindow) {
            await navigatedWindow.focus();
            return;
          }
        } catch {
          // A closed or restricted client should not block opening the target.
        }
      }

      await self.clients.openWindow(targetUrl.href);
    })(),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  if (!event.newSubscription) {
    return;
  }

  event.waitUntil(
    (async () => {
      const saveResponse = await fetch("/api/push/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: event.newSubscription.toJSON(),
        }),
      });
      if (!saveResponse.ok) {
        throw new Error("The replacement push subscription could not be saved.");
      }

      if (
        event.oldSubscription?.endpoint &&
        event.oldSubscription.endpoint !== event.newSubscription.endpoint
      ) {
        const removeResponse = await fetch("/api/push/subscriptions", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            endpoint: event.oldSubscription.endpoint,
          }),
        });
        if (!removeResponse.ok) {
          throw new Error("The previous push subscription could not be removed.");
        }
      }
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    request.headers.has("range") ||
    request.destination === "video" ||
    /\.(?:m3u8|mpd|mp4|m4s|ts)(?:$|\?)/i.test(url.pathname)
  ) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response.ok) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put("/", response.clone());
          }
          return response;
        } catch {
          const cachedShell = await caches.match("/");
          return cachedShell || Response.error();
        }
      })(),
    );
    return;
  }

  const isStaticAsset =
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest";

  if (!isStaticAsset) {
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cachedResponse = await cache.match(url.pathname);
      if (cachedResponse) {
        return cachedResponse;
      }

      const response = await fetch(request);
      if (response.ok) {
        await cache.put(url.pathname, response.clone());
      }
      return response;
    })(),
  );
});

async function activateWhenClientsAreSafe() {
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  if (windows.length === 0) {
    await self.skipWaiting();
    return;
  }

  const safetyChecks = await Promise.all(
    windows.map((client) => requestClientSafety(client)),
  );
  if (safetyChecks.every((isSafe) => isSafe === true)) {
    for (const client of windows) {
      client.postMessage({ type: "UPDATE_ACTIVATING" });
    }
    await self.skipWaiting();
    return;
  }

  for (const client of windows) {
    client.postMessage({ type: "UPDATE_DEFERRED" });
  }
}

function requestClientSafety(client) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => {
      channel.port1.close();
      resolve(false);
    }, 5000);

    channel.port1.onmessage = (event) => {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(event.data?.active === false);
    };

    try {
      client.postMessage(
        {
          type: "CHECK_LIVE_SESSION_BEFORE_UPDATE",
          activationRequested: true,
        },
        [channel.port2],
      );
    } catch {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(false);
    }
  });
}
