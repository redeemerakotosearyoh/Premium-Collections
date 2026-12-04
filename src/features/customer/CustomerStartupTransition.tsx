import { useEffect, useState, type ReactNode } from "react";

export function CustomerStartupTransition({
  children,
  ready,
}: {
  children: ReactNode;
  ready: boolean;
}) {
  const [hasDismissedLoader, setHasDismissedLoader] = useState(false);

  useEffect(() => {
    if (!ready || hasDismissedLoader) {
      return;
    }

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const timeout = window.setTimeout(
      () => setHasDismissedLoader(true),
      reducedMotion ? 0 : 240,
    );
    return () => window.clearTimeout(timeout);
  }, [hasDismissedLoader, ready]);

  return (
    <>
      <div
        aria-hidden={!ready}
        className={`customer-startup-content${ready ? " is-visible" : ""}`}
      >
        {children}
      </div>
      {!hasDismissedLoader && (
        <div
          aria-hidden={ready}
          aria-live={!ready ? "polite" : undefined}
          className={`customer-startup-screen${ready ? " is-leaving" : ""}`}
          role={!ready ? "status" : undefined}
        >
          <span aria-hidden="true" className="customer-startup-spinner" />
          <span className="sr-only">Preparing Premium Collections</span>
        </div>
      )}
    </>
  );
}

export function CustomerLiveSearchTransition() {
  return (
    <div
      aria-live="polite"
      className="customer-live-search-screen"
      role="status"
    >
      <span aria-hidden="true" className="customer-live-search-spinner" />
      <p className="customer-live-search-label">SEARCHING FOR LIVE</p>
      <p className="customer-live-search-description">
        Checking whether Daavi is live…
      </p>
    </div>
  );
}
