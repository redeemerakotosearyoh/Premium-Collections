import { useCallback, useLayoutEffect, useRef, useState } from "react";

type DevicePlatform = "ios" | "android" | "windows" | "macos" | "other";
type BrowserName = "safari" | "chrome" | "edge" | "other";
type InstallStatus =
  | "ready"
  | "installing"
  | "accepted"
  | "cancelled"
  | "installed"
  | "failed";
type InstallResult = "accepted" | "cancelled" | "failed" | "installed";
type ConnectionStatus = "online" | "offline" | "reconnected";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

function isStandaloneLaunch() {
  if (typeof window === "undefined") {
    return false;
  }

  const standaloneNavigator = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    standaloneNavigator.standalone === true
  );
}

function getDeviceDetails(): { platform: DevicePlatform; browser: BrowserName } {
  const userAgent = navigator.userAgent.toLowerCase();
  const platform = navigator.platform.toLowerCase();
  const isIPadOS =
    platform === "macintel" && navigator.maxTouchPoints > 1;

  let devicePlatform: DevicePlatform = "other";
  if (/iphone|ipad|ipod/.test(userAgent) || isIPadOS) {
    devicePlatform = "ios";
  } else if (/android/.test(userAgent)) {
    devicePlatform = "android";
  } else if (/windows/.test(userAgent)) {
    devicePlatform = "windows";
  } else if (/macintosh|mac os x/.test(userAgent)) {
    devicePlatform = "macos";
  }

  let browser: BrowserName = "other";
  if (/edg\//.test(userAgent)) {
    browser = "edge";
  } else if (/chrome|chromium|crios/.test(userAgent)) {
    browser = "chrome";
  } else if (/safari/.test(userAgent)) {
    browser = "safari";
  }

  return { platform: devicePlatform, browser };
}

export function usePwaInstall() {
  const [isInstalled, setIsInstalled] = useState(isStandaloneLaunch);
  const [hasNativePrompt, setHasNativePrompt] = useState(false);
  const [installStatus, setInstallStatus] = useState<InstallStatus>(() =>
    isStandaloneLaunch() ? "installed" : "ready",
  );
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
    () => (navigator.onLine ? "online" : "offline"),
  );
  const promptEvent = useRef<InstallPromptEvent | null>(null);
  const reconnectTimer = useRef<number | null>(null);
  const installationConfirmed = useRef(isStandaloneLaunch());
  const device = getDeviceDetails();

  useLayoutEffect(() => {
    const displayMode = window.matchMedia("(display-mode: standalone)");
    const syncInstalledMode = () => {
      const installed = isStandaloneLaunch();
      setIsInstalled(installed);
      if (installed) {
        installationConfirmed.current = true;
        setInstallStatus("installed");
      }
    };

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      promptEvent.current = event as InstallPromptEvent;
      setHasNativePrompt(true);
    };

    const handleAppInstalled = () => {
      promptEvent.current = null;
      setHasNativePrompt(false);
      installationConfirmed.current = true;
      setIsInstalled(true);
      setInstallStatus("installed");
    };

    const handleOffline = () => {
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
      }
      setConnectionStatus("offline");
    };

    const handleOnline = () => {
      setConnectionStatus((current) =>
        current === "offline" ? "reconnected" : "online",
      );
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
      }
      reconnectTimer.current = window.setTimeout(() => {
        setConnectionStatus("online");
        reconnectTimer.current = null;
      }, 3500);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    if (typeof displayMode.addEventListener === "function") {
      displayMode.addEventListener("change", syncInstalledMode);
    } else {
      displayMode.addListener(syncInstalledMode);
    }
    syncInstalledMode();

    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt,
      );
      window.removeEventListener("appinstalled", handleAppInstalled);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      if (typeof displayMode.removeEventListener === "function") {
        displayMode.removeEventListener("change", syncInstalledMode);
      } else {
        displayMode.removeListener(syncInstalledMode);
      }
      if (reconnectTimer.current !== null) {
        window.clearTimeout(reconnectTimer.current);
      }
    };
  }, []);

  const install = useCallback(async (): Promise<InstallResult> => {
    const prompt = promptEvent.current;
    if (!prompt) {
      setInstallStatus("failed");
      return "failed";
    }

    setInstallStatus("installing");
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      promptEvent.current = null;
      setHasNativePrompt(false);
      if (installationConfirmed.current || isStandaloneLaunch()) {
        installationConfirmed.current = true;
        setIsInstalled(true);
        setInstallStatus("installed");
        return "installed";
      }
      const result =
        choice.outcome === "accepted" ? "accepted" : "cancelled";
      setInstallStatus(result);
      return result;
    } catch (error) {
      console.error("The browser installation prompt failed.", error);
      promptEvent.current = null;
      setHasNativePrompt(false);
      setInstallStatus("failed");
      return "failed";
    }
  }, []);

  return {
    ...device,
    connectionStatus,
    hasNativePrompt,
    install,
    installStatus,
    secureContext: window.isSecureContext,
    isInstalled,
    isStandalone: isStandaloneLaunch(),
  };
}

export type PwaInstallController = ReturnType<typeof usePwaInstall>;
