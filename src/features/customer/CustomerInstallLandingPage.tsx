import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Plus, Share, X } from "lucide-react";
import type { PwaInstallController } from "../pwa/usePwaInstall";

type InstallationGuide =
  | "ios"
  | "manual"
  | "secure"
  | "offline"
  | "accepted"
  | "cancelled"
  | "failed"
  | null;

type CustomerInstallLandingPageProps = {
  pwa: PwaInstallController;
  onContinue: () => void;
  continueHref?: string;
  isLiveInvitation?: boolean;
};

export function CustomerInstallLandingPage({
  pwa,
  onContinue,
  continueHref = "/",
  isLiveInvitation = false,
}: CustomerInstallLandingPageProps) {
  const [guide, setGuide] = useState<InstallationGuide>(null);
  const installButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!guide) {
      return;
    }

    closeButtonRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setGuide(null);
        installButtonRef.current?.focus();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [guide]);

  const handleInstall = async () => {
    if (pwa.platform === "ios") {
      setGuide("ios");
      return;
    }
    if (!pwa.secureContext) {
      setGuide("secure");
      return;
    }
    if (pwa.connectionStatus === "offline") {
      setGuide("offline");
      return;
    }
    if (pwa.hasNativePrompt) {
      setGuide(await pwa.install());
      return;
    }
    setGuide("manual");
  };

  const closeGuide = () => {
    setGuide(null);
    installButtonRef.current?.focus();
  };

  return (
    <main className="customer-install-landing">
      <img
        alt="Premium Collections artwork of a woman sitting in a shopping basket"
        className="customer-install-landing__artwork"
        fetchPriority="high"
        height={512}
        src="/assets/daavis-live-512.webp"
        width={512}
      />
      <h1 className="customer-install-landing__brand">Premium Collections</h1>
      <div className="customer-install-landing__actions">
        <button
          aria-busy={pwa.installStatus === "installing"}
          className="customer-install-landing__install"
          disabled={pwa.installStatus === "installing"}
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
          Install App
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
                {guide === "ios"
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

            {guide === "accepted" && (
              <p aria-live="polite" className="customer-install-guide__copy">
                Your browser accepted the request. Installation is not confirmed
                until the browser finishes and reports that the app is installed.
              </p>
            )}

            {guide === "cancelled" && (
              <p className="customer-install-guide__copy">
                Installation was cancelled. You can try again or follow your
                browser&apos;s manual installation steps.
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
