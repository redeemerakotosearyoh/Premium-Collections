import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Plus, Share, X } from "lucide-react";
import type { PwaInstallController } from "../pwa/usePwaInstall";

type InstallationGuide =
  | "ios"
  | "android"
  | "manual"
  | "secure"
  | "offline"
  | "accepted"
  | "cancelled"
  | "failed"
  | "installed"
  | null;

type CustomerInstallLandingPageProps = {
  pwa: PwaInstallController;
  onContinue: () => void;
  onInstallAttemptStarted: () => void;
  continueHref?: string;
  isLiveInvitation?: boolean;
};

export function CustomerInstallLandingPage({
  pwa,
  onContinue,
  onInstallAttemptStarted,
  continueHref = "/",
  isLiveInvitation = false,
}: CustomerInstallLandingPageProps) {
  const [requestedGuide, setRequestedGuide] =
    useState<InstallationGuide>(null);
  const [showInstallProgress, setShowInstallProgress] = useState(false);
  const [isGuideDismissed, setIsGuideDismissed] = useState(false);
  const installButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const installProgressTimerRef = useRef<number | null>(null);
  const guide =
    pwa.installStatus === "installed" && !isGuideDismissed
      ? "installed"
      : requestedGuide;

  useEffect(() => {
    if (!guide) {
      return;
    }

    closeButtonRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setRequestedGuide(null);
        setIsGuideDismissed(true);
        setShowInstallProgress(false);
        if (installProgressTimerRef.current !== null) {
          window.clearTimeout(installProgressTimerRef.current);
          installProgressTimerRef.current = null;
        }
        installButtonRef.current?.focus();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [guide]);

  useEffect(
    () => () => {
      if (installProgressTimerRef.current !== null) {
        window.clearTimeout(installProgressTimerRef.current);
      }
    },
    [],
  );

  const handleInstall = async () => {
    onInstallAttemptStarted();
    setIsGuideDismissed(false);
    if (pwa.platform === "android") {
      setRequestedGuide("android");
      window.location.assign(pwa.androidApkUrl);
      return;
    }
    if (pwa.platform === "ios") {
      setRequestedGuide("ios");
      return;
    }
    if (!pwa.secureContext) {
      setRequestedGuide("secure");
      return;
    }
    if (pwa.connectionStatus === "offline") {
      setRequestedGuide("offline");
      return;
    }
    const result = await pwa.install();
    if (result === "unavailable") {
      setRequestedGuide("manual");
      return;
    }
    if (result === "accepted") {
      setRequestedGuide("accepted");
      setShowInstallProgress(true);
      installProgressTimerRef.current = window.setTimeout(() => {
        setShowInstallProgress(false);
        installProgressTimerRef.current = null;
      }, 20_000);
    } else {
      setRequestedGuide(result);
      setShowInstallProgress(false);
    }
  };

  const closeGuide = () => {
    setRequestedGuide(null);
    setIsGuideDismissed(true);
    if (installProgressTimerRef.current !== null) {
      window.clearTimeout(installProgressTimerRef.current);
      installProgressTimerRef.current = null;
    }
    installButtonRef.current?.focus();
  };

  return (
    <main className="customer-install-landing">
      <img
        alt="Premium Collections artwork of a woman sitting in a shopping basket"
        className="customer-install-landing__artwork"
        fetchPriority="high"
        height={512}
        src="/icons/daavis-live-christmas-512.png"
        width={512}
      />
      <h1 className="customer-install-landing__brand">Premium Collections</h1>
      <div className="customer-install-landing__actions">
        <button
          aria-busy={pwa.installStatus === "installing"}
          className="customer-install-landing__install"
          disabled={pwa.installStatus === "installing" || pwa.isInstalled}
          onClick={handleInstall}
          ref={installButtonRef}
          type="button"
        >
          {pwa.installStatus === "installing" && (
            <LoaderCircle
              aria-hidden="true"
              className="animate-spin"
              size={17}
            />
          )}
          {pwa.isInstalled ? "Installed" : "Install App"}
        </button>
        <a
          className="customer-install-landing__continue"
          href={continueHref}
          onClick={(event) => {
            event.preventDefault();
            onContinue();
          }}
        >
          {isLiveInvitation ? "Continue to Live" : "Continue in browser"}
        </a>
      </div>

      {guide && (
        <div
          className="customer-install-guide-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              closeGuide();
            }
          }}
        >
          <section
            aria-labelledby="customer-install-guide-title"
            aria-modal="true"
            className="customer-install-guide"
            role="dialog"
            tabIndex={-1}
          >
            <header className="customer-install-guide__header">
              <h2
                className="customer-install-guide__title"
                id="customer-install-guide-title"
              >
                {guide === "installed"
                  ? "App installed"
                  : guide === "android"
                  ? "Download Premium Collections"
                  : guide === "ios"
                  ? "Add to Home Screen"
                  : guide === "accepted"
                    ? "Installation requested"
                    : guide === "cancelled"
                      ? "Installation cancelled"
                      : guide === "failed"
                        ? "Install from your browser"
                        : "Install Premium Collections"}
              </h2>
              <button
                aria-label="Close installation instructions"
                className="customer-install-guide__close"
                onClick={closeGuide}
                ref={closeButtonRef}
                type="button"
              >
                <X aria-hidden="true" size={19} />
              </button>
            </header>

            {guide === "android" && (
              <>
                <p className="customer-install-guide__copy">
                  The native Android APK is opening in your browser. Android may
                  ask you to allow installation from this download source.
                </p>
                <ol className="customer-install-guide__steps">
                  <li>
                    <span className="customer-install-guide__step-number">1</span>
                    <span>Open the downloaded Premium Collections APK.</span>
                  </li>
                  <li>
                    <span className="customer-install-guide__step-number">2</span>
                    <span>
                      If Android blocks it, allow installation from that browser
                      or file manager and return to the download.
                    </span>
                  </li>
                  <li>
                    <span className="customer-install-guide__step-number">3</span>
                    <span>
                      Keep this PWA installed; it remains available for viewers.
                    </span>
                  </li>
                </ol>
              </>
            )}

            {guide === "ios" && (
              <>
                {pwa.browser !== "safari" && (
                  <p className="customer-install-guide__notice">
                    Open this page in Safari first. iOS does not allow other
                    browsers to install the supported home-screen app.
                  </p>
                )}
                <ol className="customer-install-guide__steps">
                  <li>
                    <span className="customer-install-guide__step-number">1</span>
                    <span className="customer-install-guide__step-icon">
                      <Share aria-hidden="true" size={17} />
                    </span>
                    <span>Tap Safari&apos;s Share button.</span>
                  </li>
                  <li>
                    <span className="customer-install-guide__step-number">2</span>
                    <span className="customer-install-guide__step-icon">
                      <Plus aria-hidden="true" size={17} />
                    </span>
                    <span>Choose Add to Home Screen.</span>
                  </li>
                  <li>
                    <span className="customer-install-guide__step-number">3</span>
                    <span className="customer-install-guide__step-icon">
                      <Plus aria-hidden="true" size={17} />
                    </span>
                    <span>Tap Add to confirm.</span>
                  </li>
                </ol>
              </>
            )}

            {guide === "manual" && (
              <p className="customer-install-guide__copy">
                {getManualInstallInstructions(pwa)}
              </p>
            )}

            {guide === "secure" && (
              <p className="customer-install-guide__copy">
                Installation is available from the secure HTTPS version of
                Premium Collections.
              </p>
            )}

            {guide === "offline" && (
              <p className="customer-install-guide__copy">
                Connect to the internet, then try installing Premium Collections
                again.
              </p>
            )}

            {guide === "accepted" && showInstallProgress && (
              <div className="customer-install-guide__progress-copy">
                <p className="customer-install-guide__copy" role="status">
                  Finishing installation. Your browser does not provide an exact
                  download percentage.
                </p>
                <div
                  aria-label="App installation in progress"
                  className="customer-install-guide__progress"
                  role="progressbar"
                >
                  <span />
                </div>
              </div>
            )}

            {guide === "accepted" && !showInstallProgress && (
              <p className="customer-install-guide__copy" role="status">
                Your browser accepted the request but has not confirmed that
                installation finished. Check your phone&apos;s home screen or
                app drawer. If the app is not there, try the install steps
                again.
              </p>
            )}

            {guide === "installed" && (
              <p className="customer-install-guide__copy" role="status">
                Premium Collections is installed. Check your phone&apos;s home
                screen or app drawer for its icon
                {isLiveInvitation
                  ? ", then open it to continue to the live invitation."
                  : ", then open it to continue."}
              </p>
            )}

            {guide === "cancelled" && (
              <p className="customer-install-guide__copy">
                Installation was cancelled. You can try again whenever
                you&apos;re ready.
              </p>
            )}

            {guide === "failed" && (
              <p className="customer-install-guide__copy">
                This browser could not open its installation prompt.{" "}
                {getManualInstallInstructions(pwa)}
              </p>
            )}

            {!pwa.secureContext && guide !== "secure" && (
              <p className="customer-install-guide__notice">
                Installation requires a secure HTTPS website.
              </p>
            )}

            <button
              className="customer-install-guide__done"
              onClick={closeGuide}
              type="button"
            >
              Done
            </button>
          </section>
        </div>
      )}
    </main>
  );
}

function getManualInstallInstructions(pwa: PwaInstallController) {
  if (pwa.platform === "android") {
    return pwa.browser === "chrome"
      ? "Open Chrome's menu (⋮), choose Install app or Add to Home screen, then confirm."
      : "Open your browser's menu or Share options and choose Install app or Add to Home screen. If neither appears, try Chrome.";
  }

  if (pwa.platform === "macos" && pwa.browser === "safari") {
    return "In a supported macOS version, choose File, then Add to Dock in Safari.";
  }

  if (
    (pwa.platform === "windows" || pwa.platform === "macos") &&
    (pwa.browser === "chrome" || pwa.browser === "edge")
  ) {
    return `Select the install icon in the ${pwa.browser === "edge" ? "Edge" : "Chrome"} address bar, or choose Install Premium Collections from the browser menu.`;
  }

  return "Use Safari on iPhone or iPad, Chrome on Android, or Chrome or Edge on desktop when your browser supports PWA installation.";
}
