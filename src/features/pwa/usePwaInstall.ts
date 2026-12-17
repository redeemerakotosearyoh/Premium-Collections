import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { isNativePublisherAvailable } from "../live/nativePublisher";

type DevicePlatform = "ios" | "android" | "windows" | "macos" | "other";
type BrowserName = "safari" | "chrome" | "edge" | "other";
type InstallStatus =
  | "ready"
  | "installing"
  | "accepted"
  | "cancelled"
  | "installed"
  | "failed";
type InstallResult =
  | "accepted"
  | "cancelled"
  | "failed"
  | "installed"
  | "unavailable";
type ConnectionStatus = "online" | "offline" | "reconnected";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};
const INSTALL_PROMPT_AVAILABLE_EVENT =
  "premium-collections:install-prompt-available";
const APP_INSTALLED_EVENT = "premium-collections:app-installed";
export const ANDROID_APK_URL =
  "https://github.com/redeemerakotosearyoh/Premium-Collections/releases/latest/download/premium-collections.apk";
let deferredInstallPrompt: InstallPromptEvent | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event as InstallPromptEvent;
    window.dispatchEvent(new Event(INSTALL_PROMPT_AVAILABLE_EVENT));
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    window.dispatchEvent(new Event(APP_INSTALLED_EVENT));
  });
}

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
  const [hasNativePrompt, setHasNativePrompt] = useState(
    () => deferredInstallPrompt !== null,
  );
  const [installStatus, setInstallStatus] = useState<InstallStatus>(() =>
    isStandaloneLaunch() ? "installed" : "ready",
  );
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
    () => (navigator.onLine ? "online" : "offline"),
  );
  const reconnectTimer = useRef<number | null>(null);
  const installationConfirmed = useRef(isStandaloneLaunch());
  const device = getDeviceDetails();
  const isNativeApp = isNativePublisherAvailable();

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

    const handleInstallPromptAvailable = () => {
      setHasNativePrompt(deferredInstallPrompt !== null);
    };

    const handleAppInstalled = () => {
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

    window.addEventListener(
      INSTALL_PROMPT_AVAILABLE_EVENT,
      handleInstallPromptAvailable,
    );
    window.addEventListener(APP_INSTALLED_EVENT, handleAppInstalled);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    if (typeof displayMode.addEventListener === "function") {
      displayMode.addEventListener("change", syncInstalledMode);
    } else {
      displayMode.addListener(syncInstalledMode);
    }
    handleInstallPromptAvailable();
    syncInstalledMode();

    return () => {
      window.removeEventListener(
        INSTALL_PROMPT_AVAILABLE_EVENT,
        handleInstallPromptAvailable,
      );
      window.removeEventListener(APP_INSTALLED_EVENT, handleAppInstalled);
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
    const prompt = deferredInstallPrompt;
    if (!prompt) {
      return "unavailable";
    }

    deferredInstallPrompt = null;
    setHasNativePrompt(false);
    setInstallStatus("installing");
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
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
    isNativeApp,
    androidApkUrl: ANDROID_APK_URL,
  };
}

export type PwaInstallController = ReturnType<typeof usePwaInstall>;
