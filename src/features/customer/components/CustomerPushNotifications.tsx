import { useState } from "react";
import {
  Bell,
  BellOff,
  Check,
  LoaderCircle,
  X,
} from "lucide-react";
import { usePushNotifications } from "../hooks/usePushNotifications";

export function CustomerPushNotifications() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const push = usePushNotifications();
  const isPromptVisible = push.status === "prompt";
  const isVisible = settingsOpen || isPromptVisible;

  function handleDismiss() {
    push.dismiss();
    setSettingsOpen(false);
  }

  return (
    <>
      <button
        aria-controls="customer-push-settings"
        aria-expanded={isVisible}
        aria-label="Notification settings"
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-control border border-white/20 bg-white/10 text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        onClick={() => setSettingsOpen((open) => !open)}
        type="button"
      >
        {push.status === "subscribed" ? (
          <Bell aria-hidden="true" size={17} />
        ) : (
          <BellOff aria-hidden="true" size={17} />
        )}
      </button>

      {isVisible && (
        <section
          aria-labelledby="customer-push-heading"
          className="fixed right-3 top-16 z-50 w-[min(22rem,calc(100vw-1.5rem))] rounded-card border border-white/15 bg-charcoal/95 p-4 text-white shadow-soft backdrop-blur-md"
          id="customer-push-settings"
          role="dialog"
        >
          <header className="flex items-start justify-between gap-3">
            <div>
              <h2
                className="font-heading text-sm font-semibold"
                id="customer-push-heading"
              >
                {push.status === "subscribed"
                  ? "Notifications are on"
                  : "Get notified when we're live"}
              </h2>
              <p className="mt-1 text-xs leading-5 text-white/75">
                Get an alert when a Daavi&apos;s Live shopping session starts.
                Sound and presentation follow your device settings.
              </p>
            </div>
            <button
              aria-label="Close notification settings"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-control text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              onClick={() => {
                if (push.status === "prompt") {
                  handleDismiss();
                } else {
                  setSettingsOpen(false);
                }
              }}
              type="button"
            >
              <X aria-hidden="true" size={16} />
            </button>
          </header>

          {push.status === "denied" && (
            <p className="mt-3 text-xs leading-5 text-white/75" role="status">
              Notifications are blocked in this browser. You can change that in
              the browser or device settings.
            </p>
          )}
          {push.status === "unsupported" && (
            <p className="mt-3 text-xs leading-5 text-white/75" role="status">
              Push notifications are not available in this browser context.
              Install and open the app in a supported browser to enable them.
            </p>
          )}
          {push.status === "error" && (
            <p className="mt-3 text-xs leading-5 text-rose-200" role="alert">
              {push.errorMessage}
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            {push.status !== "subscribed" &&
              push.status !== "denied" &&
              push.status !== "unsupported" &&
              push.status !== "working" && (
                <button
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-control bg-white px-3 text-sm font-semibold text-charcoal hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                  onClick={() => {
                    setSettingsOpen(true);
                    void push.enable();
                  }}
                  type="button"
                >
                  {push.status === "error" ? "Try again" : "Enable notifications"}
                </button>
              )}
            {push.status === "subscribed" && (
              <button
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-control border border-white/25 px-3 text-sm font-semibold text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                onClick={() => void push.disable()}
                type="button"
              >
                <BellOff aria-hidden="true" size={15} />
                Turn off
              </button>
            )}
            {push.status === "prompt" && (
              <button
                className="min-h-10 rounded-control px-3 text-sm font-medium text-white/75 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                onClick={handleDismiss}
                type="button"
              >
                Not now
              </button>
            )}
            {push.status === "working" && (
              <span
                className="inline-flex min-h-10 items-center gap-2 text-sm text-white/80"
                role="status"
              >
                <LoaderCircle
                  aria-hidden="true"
                  className="animate-spin"
                  size={16}
                />
                Updating notification settings
              </span>
            )}
            {push.status === "subscribed" && (
              <span className="inline-flex min-h-10 items-center gap-1 text-xs text-white/70">
                <Check aria-hidden="true" size={14} />
                You can turn these off at any time.
              </span>
            )}
          </div>
        </section>
      )}
    </>
  );
}
