import { useEffect, useRef, useState, type FormEvent } from "react";
import { LoaderCircle } from "lucide-react";
import { NavigationBackButton } from "../../components/RoleAwareNavigation";
import { Button } from "../../components/ui/Button";
import { useSharedYouTubeConnection } from "./useSharedYouTubeConnection";
import {
  INVALID_YOUTUBE_LIVE_URL,
  parseYouTubeLiveUrl,
} from "./youtubeLiveUrl";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";

type LiveConnectionPageProps = {
  dashboardRole: "business-owner" | "developer";
  token: string | null;
  onBack: () => void;
  onNavigate: (path: string) => void;
  onConnectFlowStart: () => void;
  onConnectFlowSettled: () => void;
  onConnected: (videoId: string | null) => void;
};

type ConnectState = "idle" | "saving";

export function LiveConnectionPage({
  dashboardRole,
  token,
  onBack,
  onConnectFlowStart,
  onConnectFlowSettled,
  onConnected,
}: LiveConnectionPageProps) {
  const {
    connection,
    error: backendError,
    isLoading,
    refresh,
    updateConnection,
  } = useSharedYouTubeConnection();
  const [youtubeLink, setYoutubeLink] = useState("");
  const [connectState, setConnectState] = useState<ConnectState>("idle");
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const inputVideoId = parseYouTubeLiveUrl(youtubeLink);
  const isBusy = connectState === "saving";

  useEffect(() => {
    if (!connectionError) return;
    const timeoutId = window.setTimeout(() => setConnectionError(null), 5_000);
    return () => window.clearTimeout(timeoutId);
  }, [connectionError]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;

    const videoId = parseYouTubeLiveUrl(youtubeLink);
    if (!videoId) {
      setConnectionError(INVALID_YOUTUBE_LIVE_URL);
      return;
    }

    inFlight.current = true;
    setConnectionError(null);
    setConnectState("saving");
    onConnectFlowStart();
    try {
      const { connection: savedConnection } = await updateConnection(
        youtubeLink.trim(),
        token,
      );
      if (savedConnection.videoId !== videoId) {
        throw new Error(
          "The server saved a different video than the one in the link. Check the URL and try again.",
        );
      }
      onConnected(savedConnection.videoId);
    } catch (error) {
      setConnectionError(
        normalizeUserFacingError(
          error,
          "The YouTube Live link could not be connected.",
        ),
      );
    } finally {
      inFlight.current = false;
      setConnectState("idle");
      onConnectFlowSettled();
    }
  }

  return (
    <div className="flex min-h-[100svh] flex-col bg-canvas text-primary">
      <header className="flex min-h-16 items-center border-b border-border bg-white px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <NavigationBackButton onBack={onBack} />
          <p className="font-heading text-sm font-bold tracking-tight">
            Premium Collections <span className="font-normal text-muted">/ Connect</span>
          </p>
        </div>
      </header>

      <main className="grid flex-1 place-items-center px-4 py-8">
        <section
          aria-labelledby="connect-youtube-heading"
          className="w-full max-w-md rounded-card border border-border bg-white p-5 shadow-soft sm:p-8"
        >
          <h1
            className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl"
            id="connect-youtube-heading"
          >
            Connect a YouTube Live Stream
          </h1>
          {dashboardRole === "business-owner" ? (
            <div className="mt-5 rounded-control border border-border bg-soft-grey/60 p-4">
              <p className="text-sm font-semibold text-primary">
                YouTube publishing is managed by the Developer
              </p>
              <p className="mt-1 text-xs leading-5 text-secondary">
                The connected YouTube channel cannot be changed from the Owner
                account. Use GO LIVE in the Android Owner studio to start a new
                broadcast on the authorized channel.
              </p>
            </div>
          ) : (
          <>
            <p className="mt-4 text-xs leading-5 text-secondary">
              YouTube channel authorization is managed in Developer App
              Management.
            </p>
            <form
              aria-busy={isBusy}
              className="mt-5 grid gap-3"
              onSubmit={(event) => void handleSubmit(event)}
            >
            <label
              className="text-sm font-medium text-primary"
              htmlFor="youtube-live-link"
            >
              YouTube Live link
            </label>
            <input
              autoComplete="off"
              className="min-h-12 w-full rounded-control border border-border bg-white px-3 text-sm text-primary placeholder:text-muted focus-visible:border-charcoal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20 disabled:cursor-not-allowed disabled:bg-soft-grey"
              disabled={isBusy}
              id="youtube-live-link"
              onChange={(event) => {
                setYoutubeLink(event.target.value);
                setConnectionError(null);
              }}
              placeholder="Paste YouTube Live link"
              type="text"
              value={youtubeLink}
            />
            {inputVideoId && (
              <p className="text-xs text-secondary" role="status">
                YouTube link format accepted.
              </p>
            )}
            {connectionError && (
              <p className="text-sm text-error" role="alert">
                {connectionError}
              </p>
            )}
            {backendError && !connectionError && (
              <p className="text-sm text-secondary" role="status">
                The saved connection status is unavailable. You can still enter
                a new YouTube Live link.
              </p>
            )}
            {backendError && (
              <Button
                disabled={isLoading || isBusy}
                onClick={() => void refresh()}
                type="button"
                variant="subtle"
              >
                {isLoading ? "Checking connection…" : "Retry connection check"}
              </Button>
            )}
            <Button disabled={isBusy || !youtubeLink.trim()} type="submit">
              {isBusy ? (
                <>
                  <LoaderCircle
                    aria-hidden="true"
                    className="animate-spin"
                    size={16}
                  />
                  Connecting…
                </>
              ) : connection ? (
                "Update Stream"
              ) : (
                "Connect Stream"
              )}
            </Button>
            </form>
          </>
          )}

          <Button
            className="mt-3 w-full"
            disabled={isBusy}
            onClick={() => onConnected(connection?.videoId ?? null)}
            type="button"
            variant="secondary"
          >
            Open Live Interface
          </Button>
        </section>
      </main>
    </div>
  );
}
