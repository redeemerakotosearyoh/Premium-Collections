import { useState } from "react";
import {
  ArrowDownToLine,
  CircleAlert,
  CircleCheck,
  LoaderCircle,
  Share,
  WifiOff,
  X,
} from "lucide-react";
import type { PwaInstallController } from "./usePwaInstall";

const dismissedStorageKey = "daavis-live:pwa-install-banner-dismissed";

type PwaInstallBannerProps = {
  pwa: PwaInstallController;
};

export function PwaInstallBanner({ pwa }: PwaInstallBannerProps) {
  const [isDismissed, setIsDismissed] = useState(readDismissedState);
  const [showOptions, setShowOptions] = useState(false);
  const [guidanceRequested, setGuidanceRequested] = useState(false);
  const isIos = pwa.platform === "ios";
  const isIosSafari = isIos && pwa.browser === "safari";
  const canUseNativePrompt = pwa.hasNativePrompt && !isIos;
  const bannerVisible = !isDismissed || showOptions;
  const isMobileBrowser = pwa.platform === "ios" || pwa.platform === "android";
  const guidanceVisible =
    guidanceRequested ||
    pwa.installStatus === "cancelled" ||
    pwa.installStatus === "failed";

  if (pwa.isInstalled || !isMobileBrowser) {
    return null;
  }

  const dismissBanner = () => {
    setIsDismissed(true);
    setShowOptions(false);
    setGuidanceRequested(false);
    try {
      window.localStorage.setItem(dismissedStorageKey, "true");
    } catch (error) {
      console.warn("Could not save the PWA banner dismissal.", error);
    }
  };

  const requestInstall = () => {
    if (!pwa.secureContext || pwa.connectionStatus === "offline") {
      setGuidanceRequested(true);
      return;
    }

    if (canUseNativePrompt) {
      setGuidanceRequested(false);
      void pwa.install();
      return;
    }

    setGuidanceRequested(true);
  };

  const reopenOptions = () => {
    setShowOptions(true);
    setGuidanceRequested(true);
  };

  if (!bannerVisible) {
    return (
      <div className="sticky top-0 z-40 flex justify-end border-b border-charcoal/10 bg-cream/95 px-4 py-1 backdrop-blur sm:px-6">
        <button
          aria-label="Show Premium Collections installation options"
          className="inline-flex min-h-9 items-center gap-2 rounded-full px-3 text-xs font-semibold text-charcoal/75 transition-colors hover:bg-charcoal/5 hover:text-charcoal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/40"
          onClick={reopenOptions}
          type="button"
        >
          <ArrowDownToLine aria-hidden="true" size={15} />
          Install app
        </button>
      </div>
    );
  }

  let statusMessage: string | null = null;
  let statusIcon = <CircleAlert aria-hidden="true" size={17} />;
  switch (pwa.installStatus) {
    case "installing":
      statusMessage = "Opening your browser's installation prompt…";
      statusIcon = (
        <LoaderCircle aria-hidden="true" className="animate-spin" size={17} />
      );
      break;
    case "accepted":
      statusMessage =
        "Your browser accepted the request. Installation is not confirmed until the browser reports that the app is installed.";
      break;
    case "cancelled":
      statusMessage =
        "Installation was cancelled. You can try again whenever you're ready.";
      break;
    case "installed":
      statusMessage = "Premium Collections is installed.";
      statusIcon = <CircleCheck aria-hidden="true" size={17} />;
      break;
    case "failed":
      statusMessage = "The browser couldn't start installation.";
      break;
    case "ready":
      break;
  }

  const guidancePanelVisible = Boolean(
    guidanceVisible ||
      statusMessage ||
      !pwa.secureContext ||
      pwa.connectionStatus === "offline",
  );

  return (
    <aside
      aria-label="Install Premium Collections"
      className="pwa-install-banner"
      role="region"
    >
      <div className="pwa-install-banner__inner">
        <img
          alt=""
          aria-hidden="true"
          className="pwa-install-banner__icon"
          height={192}
          src="/icons/daavis-live-192.png"
          width={192}
        />
        <div className="pwa-install-banner__copy">
          <p className="pwa-install-banner__name">
            Premium Collections
          </p>
          <p className="pwa-install-banner__subtitle">
            Install our app
          </p>
        </div>
        <div className="pwa-install-banner__actions">
          <button
            aria-controls={
              guidancePanelVisible ? "pwa-install-guidance" : undefined
            }
            aria-expanded={guidancePanelVisible}
            aria-label={
              canUseNativePrompt
                ? "Install Premium Collections"
                : isIos
                  ? "Show iPhone installation steps"
                  : "Show installation steps"
            }
            className="pwa-install-banner__install"
            disabled={pwa.installStatus === "installing"}
            onClick={requestInstall}
            type="button"
          >
            {pwa.installStatus === "installing" ? (
              <LoaderCircle
                aria-hidden="true"
                className="pwa-install-banner__button-icon animate-spin"
                size={16}
              />
            ) : (
              <ArrowDownToLine
                aria-hidden="true"
                className="pwa-install-banner__button-icon"
                size={16}
              />
            )}
            <span className="pwa-install-banner__label-short">Install</span>
            <span className="pwa-install-banner__label-full">
              Install Premium Collections
            </span>
          </button>
          <button
            aria-label="Dismiss install banner"
            className="pwa-install-banner__dismiss"
            onClick={dismissBanner}
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </button>
        </div>
      </div>

      {guidancePanelVisible && (
        <div
          className="pwa-install-banner__guidance"
          id="pwa-install-guidance"
        >
          {statusMessage && (
            <p
              aria-live="polite"
              className="flex items-start gap-2 rounded-control bg-white/80 px-3 py-2 text-sm leading-5"
              role="status"
            >
              <span className="mt-0.5 shrink-0">{statusIcon}</span>
              <span>{statusMessage}</span>
            </p>
          )}
          {guidanceVisible && (
            <div className="rounded-control bg-white/80 px-3 py-3 text-sm leading-5">
              <InstallGuidance
                browser={pwa.browser}
                isIosSafari={isIosSafari}
                platform={pwa.platform}
              />
            </div>
          )}
          {!pwa.secureContext && (
            <p
              aria-live="polite"
              className="rounded-control bg-white/80 px-3 py-2 text-sm leading-5"
              role="status"
            >
              Installation requires a secure HTTPS website. This local or
              private-network HTTP preview cannot install the PWA.
            </p>
          )}
          {pwa.connectionStatus === "offline" && (
            <p
              aria-live="polite"
              className="flex items-center gap-2 rounded-control bg-white/80 px-3 py-2 text-sm leading-5"
              role="status"
            >
              <WifiOff aria-hidden="true" size={16} />
              Connect to the internet before installing.
            </p>
          )}
        </div>
      )}
    </aside>
  );
}

function readDismissedState() {
  try {
    return window.localStorage.getItem(dismissedStorageKey) === "true";
  } catch (error) {
    console.warn("Could not read the PWA banner dismissal.", error);
    return false;
  }
}

function InstallGuidance({
  browser,
  isIosSafari,
  platform,
}: {
  browser: PwaInstallController["browser"];
  isIosSafari: boolean;
  platform: PwaInstallController["platform"];
}) {
  if (platform === "ios") {
    return (
      <div className="flex items-start gap-2">
        <Share aria-hidden="true" className="mt-0.5 shrink-0" size={17} />
        <div>
          <h2 className="font-semibold">Add Premium Collections to your Home Screen</h2>
          <ol className="mt-1 list-inside list-decimal space-y-0.5 text-charcoal/75">
            {!isIosSafari && (
              <li>Open this page in Safari first.</li>
            )}
            <li>Tap Safari&apos;s Share button.</li>
            <li>Choose Add to Home Screen.</li>
            <li>Tap Add to confirm, then launch it from your Home Screen.</li>
          </ol>
          <p className="mt-2 text-xs text-charcoal/65">
            iPhone does not offer the automatic browser install prompt. Links
            opened from other apps may stay in Safari.
          </p>
        </div>
      </div>
    );
  }

  if (platform === "android") {
    return (
      <div>
        <h2 className="font-semibold">Install from your browser</h2>
        <p className="mt-1 text-charcoal/75">
          {browser === "chrome"
            ? "Open Chrome's menu (⋮), choose Install app or Add to Home screen, then confirm."
            : "Open your browser's menu or Share options and choose Install app or Add to Home screen. If neither appears, try Chrome."}
        </p>
      </div>
    );
  }

  if (platform === "macos" && browser === "safari") {
    return (
      <div>
        <h2 className="font-semibold">Add Premium Collections to your Dock</h2>
        <p className="mt-1 text-charcoal/75">
          In supported macOS versions, choose File, then Add to Dock in Safari.
        </p>
      </div>
    );
  }

  if (
    (platform === "windows" || platform === "macos") &&
    (browser === "chrome" || browser === "edge")
  ) {
    return (
      <div>
        <h2 className="font-semibold">Install from your browser</h2>
        <p className="mt-1 text-charcoal/75">
          In {browser === "edge" ? "Edge" : "Chrome"}, select the install icon
          in the address bar or choose Install Premium Collections from the menu.
        </p>
      </div>
    );
  }

  return (
    <div>
      <h2 className="font-semibold">Installation may not be supported here</h2>
      <p className="mt-1 text-charcoal/75">
        Try Safari on iPhone or iPad, Chrome on Android, or Chrome or Edge on
        desktop. The browser only installs the app where it supports PWAs.
      </p>
    </div>
  );
}
