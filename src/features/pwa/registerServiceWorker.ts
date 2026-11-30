const updateDeferralSources = new Set<string>();

let registration: ServiceWorkerRegistration | null = null;
let hasPreviousController = false;
let hasReloadedForUpdate = false;
let pendingReloadForUpdate = false;

export function setPwaUpdateDeferred(source: string, deferred: boolean) {
  if (deferred) {
    updateDeferralSources.add(source);
    return;
  }

  updateDeferralSources.delete(source);
  if (updateDeferralSources.size === 0 && pendingReloadForUpdate) {
    pendingReloadForUpdate = false;
    reloadForUpdate();
    return;
  }
  requestSafeActivation();
}

export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) {
    return;
  }

  hasPreviousController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("message", handleServiceWorkerMessage);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hasPreviousController) {
      if (updateDeferralSources.size > 0) {
        pendingReloadForUpdate = true;
      } else {
        reloadForUpdate();
      }
    }
    hasPreviousController = true;
  });

  const checkForUpdates = () => {
    if (!navigator.onLine || !registration) {
      return;
    }
    void registration.update().catch((error: unknown) => {
      console.warn("Daavi's Live could not check for a PWA update.", error);
    });
  };

  window.addEventListener("online", checkForUpdates);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      checkForUpdates();
      requestSafeActivation();
    }
  });

  window.addEventListener("load", () => {
    void navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((serviceWorkerRegistration) => {
        registration = serviceWorkerRegistration;
        watchForWaitingWorker(serviceWorkerRegistration);
        watchForUpdateInstallation(serviceWorkerRegistration);
        checkForUpdates();
        window.setInterval(() => {
          watchForWaitingWorker(serviceWorkerRegistration);
          checkForUpdates();
        }, 60_000);
      })
      .catch((error: unknown) => {
        console.error("Daavi's Live service worker registration failed.", error);
      });
  });
}

function watchForWaitingWorker(serviceWorkerRegistration: ServiceWorkerRegistration) {
  if (serviceWorkerRegistration.waiting) {
    serviceWorkerRegistration.waiting.postMessage({
      type: "CHECK_UPDATE_SAFETY",
    });
  }
}

function watchForUpdateInstallation(serviceWorkerRegistration: ServiceWorkerRegistration) {
  serviceWorkerRegistration.addEventListener("updatefound", () => {
    const installingWorker = serviceWorkerRegistration.installing;
    if (!installingWorker) {
      return;
    }

    installingWorker.addEventListener("statechange", () => {
      if (
        installingWorker.state === "installed" &&
        serviceWorkerRegistration.waiting
      ) {
        requestSafeActivation();
      }
    });
  });
}

function requestSafeActivation() {
  registration?.waiting?.postMessage({ type: "CHECK_UPDATE_SAFETY" });
}

function reloadForUpdate() {
  if (!hasReloadedForUpdate) {
    hasReloadedForUpdate = true;
    window.location.reload();
  }
}

function handleServiceWorkerMessage(event: MessageEvent) {
  if (event.data?.type === "CHECK_LIVE_SESSION_BEFORE_UPDATE") {
    event.ports[0]?.postMessage({
      active: updateDeferralSources.size > 0,
    });
  }
}
