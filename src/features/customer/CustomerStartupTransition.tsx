import type { ReactNode } from "react";

export function CustomerStartupTransition({
  children,
  ready,
}: {
  children: ReactNode;
  ready: boolean;
}) {
  return (
    <>
      <div
        aria-hidden={!ready}
        className={`customer-startup-content${ready ? " is-visible" : ""}`}
      >
        {children}
      </div>
      {!ready && (
        <div
          aria-hidden={ready}
          aria-live="polite"
          className={`customer-startup-screen${ready ? " is-leaving" : ""}`}
          role="status"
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
