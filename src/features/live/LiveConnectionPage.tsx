import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link2, LoaderCircle, LogOut } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { useSharedYouTubeConnection } from "./useSharedYouTubeConnection";
import {
  INVALID_YOUTUBE_LIVE_URL,
  parseYouTubeLiveUrl,
} from "./youtubeLiveUrl";
import { createYouTubeLiveProbe, type YouTubeLiveProbe } from "./verifyYouTubeLiveStream";

type AdminRole = "business-owner" | "developer";

type LiveConnectionPageProps = {
  role: AdminRole;
  token: string | null;
  onLogout: () => void;
  onConnectFlowStart: () => void;
  onConnectFlowFailed: () => void;
  onConnected: () => void;
};

type ConnectState = "idle" | "parsing" | "verifying" | "verified" | "rejected";

export function LiveConnectionPage({
  role,
  token,
  onLogout,
  onConnectFlowStart,
  onConnectFlowFailed,
  onConnected,
}: LiveConnectionPageProps) {
  const { connection, error: backendError, isLoading, refresh, updateConnection } =
    useSharedYouTubeConnection();
  const [youtubeLink, setYoutubeLink] = useState("");
  const [connectState, setConnectState] = useState<ConnectState>("idle");
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const inFlight = useRef(false);
  const activeProbe = useRef<YouTubeLiveProbe | null>(null);
  const navigationTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      activeProbe.current?.cancel();
      if (navigationTimer.current !== null) {
        window.clearTimeout(navigationTimer.current);
      }
    },
    [],
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) {
      return;
    }

    inFlight.current = true;
    activeProbe.current?.cancel();
    activeProbe.current = null;
    setConnectionError(null);
    setSuccessMessage(null);
    setConnectState("parsing");

    const videoId = parseYouTubeLiveUrl(youtubeLink);
    if (!videoId) {
      setConnectionError(INVALID_YOUTUBE_LIVE_URL);
      setConnectState("rejected");
      inFlight.current = false;
      return;
    }

    const probeContainer = document.getElementById("youtube-live-probe");
    if (!probeContainer) {
      setConnectionError("The YouTube verification player could not be mounted.");
      setConnectState("rejected");
      inFlight.current = false;
      return;
    }

    setConnectState("verifying");
    const probe = createYouTubeLiveProbe(probeContainer, videoId);
    activeProbe.current = probe;
    try {
      await probe.promise;
      activeProbe.current = null;
      onConnectFlowStart();
      await updateConnection(videoId, token);
      setConnectState("verified");
      setSuccessMessage("Live stream verified and connected. Opening the live room…");
      navigationTimer.current = window.setTimeout(onConnected, 1500);
    } catch (error) {
      activeProbe.current = null;
      onConnectFlowFailed();
      setConnectionError(
        error instanceof Error
          ? error.message
          : "The shared YouTube connection could not be updated.",
      );
      setConnectState("rejected");
      inFlight.current = false;
    }
  }

  const isBusy =
    connectState === "parsing" ||
    connectState === "verifying" ||
    connectState === "verified";
  const roleLabel = role === "business-owner" ? "Business Owner" : "Developer";

  return (
    <div className="flex min-h-[100svh] flex-col bg-canvas text-primary">
      <header className="flex min-h-16 items-center justify-between border-b border-border bg-white px-4 sm:px-6">
        <div>
          <p className="font-heading text-sm font-bold tracking-tight">
            Daavi&apos;s Live <span className="font-normal text-muted">/ Connect</span>
          </p>
          <p className="text-xs text-muted">{roleLabel} access</p>
        </div>
        <button
          aria-label="Sign out of admin account"
          className="inline-flex size-11 items-center justify-center rounded-control text-muted transition-colors hover:bg-soft-grey hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
          onClick={onLogout}
          type="button"
        >
          <LogOut aria-hidden="true" size={18} />
        </button>
      </header>

      <main className="grid flex-1 place-items-center px-4 py-8">
        <section
          aria-labelledby="connect-youtube-heading"
          className="w-full max-w-lg rounded-card border border-border bg-white p-5 shadow-soft sm:p-8"
        >
          <span className="inline-flex size-11 items-center justify-center rounded-full bg-soft-grey text-primary">
            <Link2 aria-hidden="true" size={20} />
          </span>
          <h1
            className="mt-5 font-heading text-2xl font-semibold tracking-tight sm:text-3xl"
            id="connect-youtube-heading"
          >
            Connect an active YouTube Live
          </h1>
          <p className="mt-2 text-sm leading-6 text-secondary">
            Start the broadcast on YouTube or PRISM from the broadcasting phone.
            Paste its public video link here; the same verified stream is shared
            with the Owner, Developer, and customer room.
          </p>

          {isLoading ? (
            <p className="mt-6 flex items-center gap-2 text-sm text-secondary" role="status">
              <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />
              Checking the saved shared connection…
            </p>
          ) : backendError ? (
            <div className="mt-6 rounded-control border border-error/30 bg-error/5 p-3">
              <p className="text-sm leading-5 text-error" role="alert">
                The saved connection could not be verified: {backendError}
              </p>
              <Button className="mt-3 w-full" onClick={() => void refresh()} variant="secondary">
                Retry connection check
              </Button>
            </div>
          ) : (
            <>
              {connection && connection.status !== "live" && (
                <p className="mt-5 rounded-control border border-border bg-soft-grey/60 px-3 py-2 text-sm leading-5 text-secondary" role="status">
                  {connection.status === "ended"
                    ? "The previously connected broadcast has ended. Connect a new active broadcast to continue."
                    : "A saved video link is not enough to enter the live room. Verify an active broadcast below."}
                </p>
              )}
              <form
                aria-busy={isBusy}
                className="mt-6 grid gap-3"
                onSubmit={(event) => void handleSubmit(event)}
              >
                <label className="text-sm font-medium text-primary" htmlFor="youtube-live-link">
                  YouTube Live link
                </label>
                <input
                  autoComplete="url"
                  className="min-h-12 w-full rounded-control border border-border bg-white px-3 text-sm text-primary placeholder:text-muted focus-visible:border-charcoal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20 disabled:cursor-not-allowed disabled:bg-soft-grey"
                  disabled={isBusy}
                  id="youtube-live-link"
                  onChange={(event) => {
                    setYoutubeLink(event.target.value);
                    setConnectionError(null);
                    setSuccessMessage(null);
                    if (connectState === "rejected") {
                      setConnectState("idle");
                    }
                  }}
                  placeholder="https://youtube.com/live/..."
                  type="text"
                  value={youtubeLink}
                />
                {connectionError && (
                  <p className="text-sm text-error" role="alert">
                    {connectionError}
                  </p>
                )}
                {successMessage && (
                  <p className="text-sm text-green-700" role="status">
                    {successMessage}
                  </p>
                )}
                <Button className="mt-2 min-h-12 w-full" disabled={isBusy} type="submit">
                  {connectState === "parsing" || connectState === "verifying" ? (
                    <>
                      <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />
                      {connectState === "parsing" ? "Checking link…" : "Verifying live stream…"}
                    </>
                  ) : connectState === "verified" ? (
                    "Connected"
                  ) : connection ? (
                    "Verify and replace stream"
                  ) : (
                    "Verify and connect"
                  )}
                </Button>
              </form>
            </>
          )}

          <div
            aria-hidden="true"
            className="pointer-events-none fixed left-[-10000px] top-0 h-[200px] w-[320px] overflow-hidden opacity-0"
            id="youtube-live-probe"
          />
          <p className="mt-5 border-t border-border pt-4 text-xs leading-5 text-muted">
            The verification player is muted and hidden. Connecting does not
            start or control the YouTube broadcast.
          </p>
        </section>
      </main>
    </div>
  );
}
