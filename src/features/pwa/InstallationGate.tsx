import { useState } from "react";
import {
  ArrowDownToLine,
  CircleAlert,
  CircleCheck,
  LoaderCircle,
  Share,
  WifiOff,
} from "lucide-react";
import type { PwaInstallController } from "./usePwaInstall";

type InstallationGateProps = {
  pwa: PwaInstallController;
  onContinueInBrowser: () => void;
};

export function InstallationGate({
  pwa,
  onContinueInBrowser,
}: InstallationGateProps) {
  const [guidanceRequested, setGuidanceRequested] = useState(false);
  const isIosSafari = pwa.platform === "ios" && pwa.browser === "safari";
  const isAndroid = pwa.platform === "android";
  const alreadyInstalled = pwa.installStatus === "installed";
  const guidanceVisible =
    !pwa.hasNativePrompt &&
    pwa.installStatus !== "installing" &&
    pwa.installStatus !== "accepted" &&
    pwa.installStatus !== "installed" &&
    (guidanceRequested ||
      pwa.installStatus === "cancelled" ||
      pwa.installStatus === "failed");
  const canRetryAndroid =
    isAndroid &&
    guidanceVisible &&
    !pwa.hasNativePrompt &&
    pwa.connectionStatus !== "offline" &&
    !alreadyInstalled;

  const handleInstall = () => {
    if (pwa.hasNativePrompt) {
      setGuidanceRequested(false);
      void pwa.install();
      return;
    }

    setGuidanceRequested(true);
  };

  const handleAndroidRetry = () => {
    if (pwa.hasNativePrompt) {
      void pwa.install();
      return;
    }

    window.location.reload();
  };

  let statusMessage: string | null = null;
  let statusIcon = <CircleAlert aria-hidden="true" size={18} />;

  switch (pwa.installStatus) {
    case "installing":
      statusMessage = "Opening your browser's install prompt…";
      statusIcon = (
        <LoaderCircle aria-hidden="true" className="animate-spin" size={18} />
      );
      break;
    case "accepted":
      statusMessage =
        "Confirm installation in your browser, then open Daavi's Live from your Home screen or app list.";
      break;
    case "cancelled":
      statusMessage =
        "Installation was cancelled. You can try again when you're ready.";
      break;
    case "installed":
      statusMessage =
        "Daavi's Live is installed. Open it from your Home screen or app list to enter your TikTok name.";
      statusIcon = <CircleCheck aria-hidden="true" size={18} />;
      break;
    case "failed":
      statusMessage = "Installation couldn't start. You can try again.";
      break;
    case "ready":
      break;
  }

  return (
    <div className="flex min-h-[100svh] flex-col overflow-x-hidden bg-[#E9B81E] text-charcoal">
      <main className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8">
        <section className="flex w-full max-w-md flex-col items-center text-center">
          <img
            alt="Daavi's Live app artwork"
            className="size-36 object-contain sm:size-44"
            height={512}
            src="/icons/daavis-live-512.png"
            width={512}
          />
          <h1 className="mt-6 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            Daavi&apos;s Live
          </h1>
          <p className="mt-3 max-w-sm text-base leading-7 text-charcoal/80 sm:text-lg">
            Install once for easy access to live shopping.
          </p>

          {!alreadyInstalled && (
            <button
              aria-busy={pwa.installStatus === "installing"}
              aria-controls="install-guidance"
              aria-expanded={guidanceVisible}
              className="mt-8 inline-flex min-h-16 w-full items-center justify-center gap-3 rounded-control bg-charcoal px-5 py-4 text-sm font-bold tracking-[0.07em] text-white shadow-soft transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-60 sm:text-base"
              disabled={
                pwa.installStatus === "installing" ||
                pwa.connectionStatus === "offline"
              }
              onClick={handleInstall}
              type="button"
            >
              {pwa.installStatus === "installing" ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="animate-spin"
                  size={20}
                />
              ) : (
                <ArrowDownToLine aria-hidden="true" size={20} />
              )}
              {pwa.installStatus === "installing"
                ? "OPENING INSTALL PROMPT…"
                : "INSTALL DAAVI'S LIVE"}
            </button>
          )}

          <button
            className="mt-1 inline-flex min-h-11 items-center justify-center rounded-control px-3 text-xs font-medium text-charcoal/70 transition-colors hover:text-charcoal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/40"
            onClick={onContinueInBrowser}
            type="button"
          >
            Continue in browser
          </button>

          {statusMessage && (
            <div
              aria-live="polite"
              className="mt-5 flex w-full items-start gap-2.5 rounded-control bg-white/80 px-4 py-3 text-left text-sm leading-6 text-charcoal"
              role="status"
            >
              <span className="mt-0.5 shrink-0">{statusIcon}</span>
              <span>{statusMessage}</span>
            </div>
          )}

          {guidanceVisible && !alreadyInstalled && (
            <div
              aria-live="polite"
              className="mt-5 w-full rounded-control bg-white/85 px-4 py-3 text-left text-sm leading-6 text-charcoal"
              id="install-guidance"
              role="status"
            >
              <InstallGuidance
                browser={pwa.browser}
                isIosSafari={isIosSafari}
                platform={pwa.platform}
              />
            </div>
          )}

          {canRetryAndroid && (
            <button
              className="mt-3 min-h-11 rounded-control px-4 py-2 text-sm font-semibold text-charcoal underline underline-offset-4 hover:text-charcoal/75"
              onClick={handleAndroidRetry}
              type="button"
            >
              Try again
            </button>
          )}

          {pwa.connectionStatus === "offline" && (
            <p
              aria-live="polite"
              className="mt-5 flex items-center justify-center gap-2 text-sm font-medium text-charcoal"
              role="status"
            >
              <WifiOff aria-hidden="true" size={17} />
              Connect to the internet to install the app.
            </p>
          )}
        </section>
      </main>

      <footer className="flex justify-center px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <nav
          aria-label="Account access"
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1"
        >
          <a
            className="inline-flex min-h-11 items-center rounded-control px-3 py-2 text-xs font-medium text-charcoal/80 underline-offset-4 transition-colors hover:text-charcoal hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/40"
            href="/business/login"
          >
            Business Owner Access
          </a>
          <a
            className="inline-flex min-h-11 items-center rounded-control px-3 py-2 text-xs font-medium text-charcoal/80 underline-offset-4 transition-colors hover:text-charcoal hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/40"
            href="/developer/login"
          >
            Developer Access
          </a>
        </nav>
      </footer>
    </div>
  );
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
  if (platform === "ios" && isIosSafari) {
    return (
      <p className="flex items-start gap-2">
        <Share aria-hidden="true" className="mt-1 shrink-0" size={16} />
        <span>
          In Safari, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong> and <strong>Add</strong>.
        </span>
      </p>
    );
  }

  if (platform === "ios") {
    return (
      <p>
        Open this browser&apos;s <strong>Share</strong> or menu options and
        choose <strong>Add to Home Screen</strong>. If that option isn&apos;t
        available, open this page in Safari and tap <strong>Share</strong> →{" "}
        <strong>Add to Home Screen</strong> → <strong>Add</strong>.
      </p>
    );
  }

  if (platform === "android") {
    return (
      <p>
        {browser === "chrome"
          ? "Open Chrome's menu (⋮), choose Install app or Add to Home screen, then confirm."
          : "Open this browser's menu or Share options and choose Install app or Add to Home screen. If neither is available, open this page in Chrome and use its menu (⋮)."}
      </p>
    );
  }

  if (platform === "macos" && browser === "safari") {
    return (
      <p>
        In supported macOS versions, choose <strong>File</strong> →{" "}
        <strong>Add to Dock</strong> in Safari.
      </p>
    );
  }

  if (
    (platform === "windows" || platform === "macos") &&
    (browser === "chrome" || browser === "edge")
  ) {
    return (
      <p>
        In {browser === "edge" ? "Edge" : "Chrome"}, open the menu and choose{" "}
        <strong>Install Daavi&apos;s Live</strong>.
      </p>
    );
  }

  if (platform === "windows" || platform === "macos") {
    return (
      <p>
        This browser doesn't offer installation. Open this page in Chrome or
        Edge.
      </p>
    );
  }

  return (
    <p>
      This browser doesn't offer installation. Open this page in Chrome or
      Safari on your device.
    </p>
  );
}
