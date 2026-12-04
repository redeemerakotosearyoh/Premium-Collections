import {
  isPwaUpdateDeferred,
  setPwaUpdateDeferred,
  subscribeToPwaUpdateSafetyChanges,
} from "./pwaUpdateDeferral.js";

export { setPwaUpdateDeferred };

let registration: ServiceWorkerRegistration | null = null;
let registrationStarted = false;
let applicationVersionMismatch = false;
let latestBuildId: string | null = null;
let updateActivationRequested = false;
let pendingReloadForUpdate = false;
let hasReloadedForUpdate = false;
let versionCheckFailureReported = false;

subscribeToPwaUpdateSafetyChanges(() => {
  if (isPwaUpdateDeferred()) {
    return;
  }

  if (pendingReloadForUpdate) {
    pendingReloadForUpdate = false;
    reloadForUpdate();
  } else if (hasPendingUpdate()) {
    requestSafeActivation();
  }
});

export function registerServiceWorker() {
  if (!import.meta.env.PROD || registrationStarted) {
    return;
  }
  registrationStarted = true;

  void checkForApplicationVersion();
  window.addEventListener("online", handleConnectionChange);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.setInterval(() => {
    void checkForApplicationVersion();
    void checkForUpdates();
  }, 60_000);

  if (!("serviceWorker" in navigator)) {
    return;
  }

  navigator.serviceWorker.addEventListener("message", handleServiceWorkerMessage);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hasPendingUpdate()) {
      void checkForApplicationVersion();
      return;
    }
    if (isPwaUpdateDeferred()) {
      pendingReloadForUpdate = true;
      return;
    }
    reloadForUpdate();
  });

  const register = () => {
    void navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((serviceWorkerRegistration) => {
        registration = serviceWorkerRegistration;
        watchForWaitingWorker(serviceWorkerRegistration);
        watchForUpdateInstallation(serviceWorkerRegistration);
        void checkForUpdates();
        if (applicationVersionMismatch) {
          verifyActiveWorkerVersion();
        }
      })
      .catch((error: unknown) => {
        console.error("Premium Collections service worker registration failed.", error);
        if (applicationVersionMismatch && !navigator.serviceWorker.controller) {
          reloadWhenSafe();
        }
      });
  };

  if (document.readyState === "complete") {
    register();
  } else {
    window.addEventListener("load", register, { once: true });
  }
}

function hasPendingUpdate() {
  return (
    applicationVersionMismatch ||
    updateActivationRequested ||
    Boolean(registration?.waiting)
  );
}

function handleConnectionChange() {
  void checkForApplicationVersion();
  void checkForUpdates();
}

function handleVisibilityChange() {
  if (document.visibilityState !== "visible") {
    return;
  }
  void checkForApplicationVersion();
  void checkForUpdates();
}

async function checkForApplicationVersion() {
  if (!navigator.onLine) {
    return;
  }

  try {
    const response = await fetch("/version.json", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Version check returned HTTP ${response.status}.`);
    }
    const version: unknown = await response.json();
    if (
      !isRecord(version) ||
      typeof version.buildId !== "string" ||
      !/^[A-Za-z0-9._-]{1,128}$/.test(version.buildId)
    ) {
      throw new Error("The application version response is invalid.");
    }

    versionCheckFailureReported = false;
    latestBuildId = version.buildId;
    applicationVersionMismatch = version.buildId !== __APP_BUILD_ID__;
    if (!applicationVersionMismatch) {
      return;
    }

    if (!("serviceWorker" in navigator)) {
      reloadWhenSafe();
    } else if (registration?.waiting) {
      requestSafeActivation();
    } else {
      void checkForUpdates();
      verifyActiveWorkerVersion();
    }
  } catch (error) {
    if (!versionCheckFailureReported) {
      console.warn("Premium Collections could not check for an application update.", error);
      versionCheckFailureReported = true;
    }
  }
}

function checkForUpdates() {
  if (!navigator.onLine || !registration) {
    return;
  }
  const currentRegistration = registration;
  void currentRegistration
    .update()
    .then(() => watchForWaitingWorker(currentRegistration))
    .catch((error: unknown) => {
      console.warn("Premium Collections could not check for a PWA update.", error);
    });
}

function watchForWaitingWorker(
  serviceWorkerRegistration: ServiceWorkerRegistration,
) {
  if (!serviceWorkerRegistration.waiting) {
    return;
  }
  updateActivationRequested = true;
  serviceWorkerRegistration.waiting.postMessage({ type: "ACTIVATE_UPDATE" });
}

function watchForUpdateInstallation(
  serviceWorkerRegistration: ServiceWorkerRegistration,
) {
  const watchedWorkers = new WeakSet<ServiceWorker>();
  const watchInstallingWorker = () => {
    const installingWorker = serviceWorkerRegistration.installing;
    if (!installingWorker || watchedWorkers.has(installingWorker)) {
      return;
    }
    watchedWorkers.add(installingWorker);

    installingWorker.addEventListener("statechange", () => {
      if (
        installingWorker.state === "installed" &&
        serviceWorkerRegistration.waiting
      ) {
        watchForWaitingWorker(serviceWorkerRegistration);
      }
    });
  };

  serviceWorkerRegistration.addEventListener("updatefound", watchInstallingWorker);
  watchInstallingWorker();
}

function requestSafeActivation() {
  if (registration?.waiting) {
    updateActivationRequested = true;
    registration.waiting.postMessage({ type: "ACTIVATE_UPDATE" });
    return;
  }

  if (!("serviceWorker" in navigator)) {
    reloadWhenSafe();
  }
}

function verifyActiveWorkerVersion() {
  const activeWorker = registration?.active;
  const expectedBuildId = latestBuildId;
  if (!activeWorker || !expectedBuildId || !("MessageChannel" in window)) {
    return;
  }

  const channel = new MessageChannel();
  const timeout = window.setTimeout(() => {
    channel.port1.close();
  }, 5_000);
  channel.port1.onmessage = (event) => {
    window.clearTimeout(timeout);
    channel.port1.close();
    if (event.data?.buildId !== expectedBuildId) {
      return;
    }
    updateActivationRequested = true;
    reloadWhenSafe();
  };

  try {
    activeWorker.postMessage({ type: "GET_BUILD_ID" }, [channel.port2]);
  } catch (error) {
    window.clearTimeout(timeout);
    channel.port1.close();
    console.warn("Premium Collections could not verify the active service worker.", error);
  }
}

function reloadWhenSafe() {
  if (!hasPendingUpdate()) {
    return;
  }
  if (isPwaUpdateDeferred()) {
    pendingReloadForUpdate = true;
    return;
  }
  reloadForUpdate();
}

function reloadForUpdate() {
  if (hasReloadedForUpdate) {
    return;
  }
  hasReloadedForUpdate = true;
  window.location.reload();
}

function handleServiceWorkerMessage(event: MessageEvent) {
  if (event.data?.type === "CHECK_LIVE_SESSION_BEFORE_UPDATE") {
    if (event.data.activationRequested === true) {
      updateActivationRequested = true;
    }
    event.ports[0]?.postMessage({
      active: isPwaUpdateDeferred(),
    });
    return;
  }

  if (event.data?.type === "UPDATE_DEFERRED") {
    updateActivationRequested = true;
  } else if (event.data?.type === "UPDATE_ACTIVATING") {
    updateActivationRequested = true;
    if (isPwaUpdateDeferred()) {
      pendingReloadForUpdate = true;
    } else {
      reloadForUpdate();
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
