import { useState } from "react";
import {
  Bell,
  BellRing,
  BellOff,
  Check,
  LoaderCircle,
  X,
} from "lucide-react";
import { usePushNotifications } from "../hooks/usePushNotifications";

type CustomerPushNotificationsProps = {
  variant?: "compact" | "landing" | "live-room";
};

export function CustomerPushNotifications({
  variant = "compact",
}: CustomerPushNotificationsProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const push = usePushNotifications();
  const isVisible = settingsOpen;

  function handleDismiss() {
    push.dismiss();
    setSettingsOpen(false);
  }

  if (variant === "landing") {
    if (push.status === "checking") {
      return null;
    }

    return (
      <section
        aria-label="Live notifications"
        className="customer-offline-notification mt-7 text-center"
      >
        {(push.status === "prompt" ||
          push.status === "dismissed" ||
          push.status === "disabled" ||
          push.status === "error") && (
          <>
            <p className="mx-auto max-w-sm text-xs leading-5 text-muted">
              Get an alert when a Premium Collections live shopping session
              starts. You can change this choice later.
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button
                className="inline-flex min-h-12 w-full max-w-xs items-center justify-center gap-2 rounded-full bg-charcoal px-5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-charcoal/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/40 focus-visible:ring-offset-2"
                onClick={() => void push.enable()}
                type="button"
              >
                <BellRing aria-hidden="true" size={17} />
                {push.status === "error"
                  ? "Try again"
                  : "NOTIFY ME WHEN DAAVI GOES LIVE"}
              </button>
              {push.status === "prompt" && (
                <button
                  className="min-h-11 rounded-full px-4 text-sm font-medium text-charcoal/70 hover:bg-black/5 hover:text-charcoal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/40"
                  onClick={handleDismiss}
                  type="button"
                >
                  Not now
                </button>
              )}
            </div>
          </>
        )}
        {push.status === "dismissed" && (
          <p className="mx-auto max-w-sm text-xs leading-5 text-muted" role="status">
            No problem. You can turn on live alerts later from notification
            settings in the live room.
          </p>
        )}
        {push.status === "disabled" && (
          <p className="mx-auto max-w-sm text-xs leading-5 text-muted" role="status">
            Live alerts are off. You can turn them back on from notification
            settings in the live room.
          </p>
        )}
        {push.status === "subscribed" && (
          <p className="mx-auto max-w-sm text-xs leading-5 text-muted" role="status">
            Live alerts are on. You can turn them off from notification settings
            in the live room.
          </p>
        )}
        {push.status === "denied" && (
          <p className="mx-auto max-w-sm text-xs leading-5 text-muted" role="status">
            Notifications are blocked in this browser. You can change that in
            your browser or device settings.
          </p>
        )}
        {push.status === "unsupported" && (
          <p className="mx-auto max-w-sm text-xs leading-5 text-muted" role="status">
            Push notifications are not available in this browser context.
          </p>
        )}
        {push.status === "working" && (
          <span className="mt-3 inline-flex min-h-11 items-center gap-2" role="status">
            <LoaderCircle aria-hidden="true" className="animate-spin" size={15} />
            <span className="text-xs">Updating notification settings</span>
          </span>
        )}
        {push.status === "error" && (
          <p
            className="mx-auto mt-2 max-w-sm text-xs leading-5 text-rose-700"
            role="alert"
          >
            {push.errorMessage}
          </p>
        )}
      </section>
    );
  }

  return (
    <>
      <button
        aria-controls="customer-push-settings"
        aria-expanded={isVisible}
        aria-label={
          variant === "live-room"
            ? push.status === "subscribed"
              ? "Notifications are on. Open notification settings."
              : push.status === "denied"
                ? "Notifications are blocked. Open notification settings."
                : push.status === "unsupported"
                  ? "Notifications are unavailable in this browser."
                  : "Open notification settings"
            : "Notification settings"
        }
        className={
          variant === "live-room"
            ? "inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/45 p-0 text-white/85 shadow-sm backdrop-blur-sm transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-60"
            : "inline-flex size-10 shrink-0 items-center justify-center rounded-control border border-white/20 bg-white/10 text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        }
        disabled={variant === "live-room" && push.status === "working"}
        onClick={() => {
          if (variant === "live-room") {
            setSettingsOpen(true);
          } else {
            setSettingsOpen((open) => !open);
          }
        }}
        type="button"
      >
        {variant === "live-room" ? (
          <>
            <BellRing aria-hidden="true" size={15} />
            <span className="sr-only">
              {push.status === "subscribed"
                ? "Alerts on"
                : push.status === "denied"
                  ? "Alerts blocked"
                  : push.status === "unsupported"
                    ? "Alerts unavailable"
                    : push.status === "disabled" || push.status === "dismissed"
                      ? "Alerts off"
                      : push.status === "working"
                        ? "Updating…"
                        : push.status === "checking"
                          ? "Checking…"
                          : "Alerts"}
            </span>
          </>
        ) : push.status === "subscribed" ? (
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
                  : push.status === "disabled"
                    ? "Notifications are off"
                    : "Get notified when we're live"}
              </h2>
              <p className="mt-1 text-xs leading-5 text-white/75">
                Get an alert when a Premium Collections shopping session starts.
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
          {push.status === "disabled" && (
            <p className="mt-3 text-xs leading-5 text-white/75" role="status">
              Alerts are off. You can turn them back on whenever you like.
            </p>
          )}
          {push.status === "dismissed" && (
            <p className="mt-3 text-xs leading-5 text-white/75" role="status">
              No problem. Enable alerts here whenever you are ready.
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
