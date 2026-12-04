import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  LoaderCircle,
  Pause,
  Play,
  Power,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Button } from "../../components/ui/Button";
import { useSharedYouTubeConnection } from "./useSharedYouTubeConnection";
import {
  INVALID_YOUTUBE_LIVE_URL,
  parseYouTubeLiveUrl,
} from "./youtubeLiveUrl";
import type { YouTubeVerificationResult } from "./sharedYouTubeConnectionContext";

type LiveToolbarPanelPosition = Pick<
  CSSProperties,
  "top" | "right" | "width"
>;

export type LiveSessionAction =
  | "start"
  | "pause"
  | "resume"
  | "end";

export type OperatorStartConfirmation = {
  operatorConfirmed: true;
  playerReady: true;
  playerStatus: "playing";
};

const liveToolbarPanelOpenEvent = "premium-collections:live-toolbar-panel-open";

function getLiveToolbarPanelPosition(
  button: HTMLButtonElement,
): LiveToolbarPanelPosition {
  const bounds = button.getBoundingClientRect();
  const verticalCenter = bounds.top + bounds.height / 2;
  const viewportWidth = document.documentElement.clientWidth;
  const safeCenter = Math.min(
    Math.max(verticalCenter, window.innerHeight * 0.4),
    window.innerHeight * 0.6,
  );
  const right = Math.min(
    Math.max(12, viewportWidth - bounds.left + 8),
    viewportWidth - 12,
  );
  const width = Math.max(
    0,
    Math.min(272, viewportWidth - right - 12),
  );

  return {
    top: safeCenter,
    right,
    width,
  };
}

export function LiveYouTubeConnectControl({
  token,
}: {
  token: string | null;
}) {
  const panelId = useId();
  const { connection, updateConnection, verifyConnection } =
    useSharedYouTubeConnection();
  const [isOpen, setIsOpen] = useState(false);
  const [youtubeLink, setYoutubeLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [verificationMessage, setVerificationMessage] = useState<string | null>(
    null,
  );
  const [panelPosition, setPanelPosition] =
    useState<LiveToolbarPanelPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const videoId = parseYouTubeLiveUrl(youtubeLink);

  useEffect(() => {
    const closeOtherPanel = (event: Event) => {
      if (event instanceof CustomEvent && event.detail !== panelId) {
        setIsOpen(false);
      }
    };
    window.addEventListener(liveToolbarPanelOpenEvent, closeOtherPanel);
    return () =>
      window.removeEventListener(liveToolbarPanelOpenEvent, closeOtherPanel);
  }, [panelId]);

  useEffect(() => {
    if (!isOpen) return;
    const updatePosition = () => {
      if (triggerRef.current) {
        setPanelPosition(getLiveToolbarPanelPosition(triggerRef.current));
      }
    };
    const visualViewport = window.visualViewport;
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    visualViewport?.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      visualViewport?.removeEventListener("resize", updatePosition);
    };
  }, [isOpen]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving) return;
    if (!videoId) {
      setError(INVALID_YOUTUBE_LIVE_URL);
      return;
    }

    setError(null);
    setIsSaving(true);
    try {
      let result = await updateConnection(youtubeLink.trim(), token);
      if (result.connection.videoId !== videoId) {
        throw new Error(
          "The server saved a different video than the one in the link. Check the URL and try again.",
        );
      }
      setVerificationMessage(getVerificationMessage(result.verification));
      for (const delayMs of getVerificationRetryDelays(result.verification)) {
        if (!shouldRetryVerification(result.verification)) {
          break;
        }
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, delayMs);
        });
        result = await verifyConnection(token);
        setVerificationMessage(getVerificationMessage(result.verification));
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "The YouTube Live link could not be connected.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="live-toolbar-action">
      <button
        aria-controls={panelId}
        aria-expanded={isOpen}
        aria-label={isOpen ? "Close YouTube connection" : "Connect YouTube Live"}
        className={`live-management-toolbar__button ${isOpen ? "is-active" : ""}`}
        data-label="YouTube"
        ref={triggerRef}
        onClick={(event) => {
          const nextOpen = !isOpen;
          if (nextOpen) {
            window.dispatchEvent(
              new CustomEvent(liveToolbarPanelOpenEvent, { detail: panelId }),
            );
            setPanelPosition(getLiveToolbarPanelPosition(event.currentTarget));
          }
          setIsOpen(nextOpen);
          setError(null);
        }}
        title="Connect or update the YouTube video shown in this room"
        type="button"
      >
        <svg
          aria-hidden="true"
          height="19"
          viewBox="0 0 24 24"
          width="19"
        >
          <rect fill="#ff0033" height="16" rx="5" width="22" x="1" y="4" />
          <path d="M10 8v8l6-4-6-4Z" fill="white" />
        </svg>
      </button>
      {isOpen &&
        panelPosition &&
        createPortal(
          <section
            aria-labelledby={`${panelId}-title`}
            className="live-toolbar-panel live-toolbar-youtube-panel"
            id={panelId}
            role="dialog"
            style={panelPosition}
          >
            <header className="live-toolbar-panel__header">
              <h2 id={`${panelId}-title`}>Connect YouTube Live</h2>
              <button
                aria-label="Close YouTube connection"
                className="live-toolbar-panel__close"
                onClick={() => setIsOpen(false)}
                type="button"
              >
                <X aria-hidden="true" size={17} />
              </button>
            </header>
            <form
              className="grid gap-2"
              onSubmit={(event) => void submit(event)}
            >
              <label className="text-xs font-medium" htmlFor={`${panelId}-link`}>
                YouTube Live link
              </label>
              <input
                autoComplete="url"
                className="live-toolbar-panel__input"
                disabled={isSaving}
                id={`${panelId}-link`}
                onChange={(event) => {
                  setYoutubeLink(event.target.value);
                  setError(null);
                  setVerificationMessage(null);
                }}
                placeholder="Paste YouTube link"
                type="text"
                value={youtubeLink}
              />
              {error && (
                <p className="text-xs leading-5 text-red-100" role="alert">
                  {error}
                </p>
              )}
              {verificationMessage && (
                <p className="text-xs leading-5 text-white/85" role="status">
                  {verificationMessage}
                </p>
              )}
              <Button
                className="live-controls-action w-full"
                data-control="connect"
                disabled={isSaving || !youtubeLink.trim()}
                type="submit"
                variant="secondary"
              >
                {isSaving ? (
                  <>
                    <LoaderCircle
                      aria-hidden="true"
                      className="animate-spin"
                      size={15}
                    />
                    Connecting…
                  </>
                ) : (
                  <>
                    <Check aria-hidden="true" size={15} />
                    Connect stream
                  </>
                )}
              </Button>
              {connection && (
                <Button
                  className="live-controls-action w-full"
                  data-control="verify"
                  disabled={isSaving}
                  onClick={() => {
                    if (isSaving) return;
                    setError(null);
                    setIsSaving(true);
                    void verifyConnection(token)
                      .then(({ verification }) =>
                        setVerificationMessage(
                          getVerificationMessage(verification),
                        ),
                      )
                      .catch((requestError: unknown) =>
                        setError(
                          requestError instanceof Error
                            ? requestError.message
                            : "The YouTube broadcast could not be rechecked.",
                        ),
                      )
                      .finally(() => setIsSaving(false));
                  }}
                  type="button"
                  variant="secondary"
                >
                  Recheck live status
                </Button>
              )}
            </form>
          </section>,
          document.body,
        )}
    </div>
  );
}

function getVerificationRetryDelays(
  verification: YouTubeVerificationResult,
): number[] {
  if (verification.status === "upcoming") {
    return [5_000, 10_000];
  }
  if (
    verification.status === "unavailable" &&
    ["network", "provider-error", "invalid-response"].includes(
      verification.reason ?? "",
    )
  ) {
    return [2_000, 5_000];
  }
  return [];
}

function shouldRetryVerification(
  verification: YouTubeVerificationResult,
): boolean {
  return (
    verification.status === "upcoming" ||
    (verification.status === "unavailable" &&
      ["network", "provider-error", "invalid-response"].includes(
        verification.reason ?? "",
      ))
  );
}

function getVerificationMessage(
  verification: YouTubeVerificationResult,
): string {
  if (verification.status === "live") {
    return "YouTube confirmed this broadcast is live. You can start the customer session.";
  }
  if (verification.status === "upcoming") {
    return "The link is connected; YouTube reports that the broadcast is scheduled or waiting to start. Checking again automatically.";
  }
  if (verification.status === "not_live") {
    return "The link is connected, but YouTube reports that this video is not live yet. Start the broadcast, then recheck.";
  }
  if (verification.status === "ended") {
    return "YouTube reports that this broadcast has ended. Connect the current viewer-facing live link.";
  }
  switch (verification.reason) {
    case "not-configured":
      return "The link is saved, but live verification is not configured. Set the server-only YOUTUBE_API_KEY in the Render environment; do not add it to frontend variables. Starting the customer session remains disabled.";
    case "invalid-api-key":
      return "YouTube rejected the API key. Replace the server-only YOUTUBE_API_KEY and verify that YouTube Data API v3 is enabled.";
    case "api-not-enabled":
      return "YouTube Data API v3 is not enabled for the configured Google Cloud project. Enable it, then recheck.";
    case "quota-exceeded":
      return "YouTube Data API quota or rate limit was reached. Wait for quota to recover or review the project's quota before rechecking.";
    case "video-unavailable":
      return "The link is connected, but YouTube could not find an accessible video. Check that the viewer link is public or unlisted and available.";
    case "not-embeddable":
      return "The link is connected, but embedding is disabled for this video. Enable embedding in YouTube or use an embeddable broadcast.";
    case "network":
    case "provider-error":
    case "invalid-response":
      return "The link is saved, but YouTube verification is temporarily unavailable. The app retried automatically; recheck shortly.";
    case "provider-rejected":
      return "YouTube rejected the verification request. Check the server-only API key, its YouTube Data API v3 restrictions, and quota.";
    default:
      return "The link is saved, but YouTube could not verify the broadcast. Recheck the viewer-facing link and try again.";
  }
}

export function LivePowerControl({
  sessionStatus,
  sessionPaused,
  sessionLoading,
  sessionError,
  isBusy,
  canStartSession,
  canOperatorConfirmStart,
  playerReady,
  previewPlaying,
  playerMuted,
  onSessionAction,
  onTogglePlayerMute,
}: {
  sessionStatus: "live" | "offline" | null;
  sessionPaused: boolean;
  sessionLoading: boolean;
  sessionError: string | null;
  isBusy: boolean;
  canStartSession: boolean;
  canOperatorConfirmStart: boolean;
  playerReady: boolean;
  previewPlaying: boolean;
  playerMuted: boolean;
  onSessionAction: (
    action: LiveSessionAction,
    confirmation?: OperatorStartConfirmation,
  ) => void | Promise<void>;
  onTogglePlayerMute: () => void;
}) {
  const panelId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [panelPosition, setPanelPosition] =
    useState<LiveToolbarPanelPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const isLive = sessionStatus === "live";
  const canStartFromPreview =
    playerReady && previewPlaying && canOperatorConfirmStart;
  const canOperate =
    !sessionLoading && !sessionError && !isBusy;

  const handleAction = (action: LiveSessionAction) => {
    let confirmation: OperatorStartConfirmation | undefined;
    if (action === "start" && !canStartSession) {
      if (!canStartFromPreview) return;
      const accepted = window.confirm(
        "YouTube could not verify this broadcast. Confirm that the playing preview is the correct active YouTube live broadcast. This starts only the Premium Collections customer room.",
      );
      if (!accepted) return;
      confirmation = {
        operatorConfirmed: true,
        playerReady: true,
        playerStatus: "playing",
      };
    }
    if (
      action === "end" &&
      !window.confirm(
        "End the Premium Collections live session? Customers will leave the live room. Your YouTube broadcast will continue.",
      )
    ) {
      return;
    }
    void onSessionAction(action, confirmation);
  };

  useEffect(() => {
    const closeOtherPanel = (event: Event) => {
      if (event instanceof CustomEvent && event.detail !== panelId) {
        setIsOpen(false);
      }
    };
    window.addEventListener(liveToolbarPanelOpenEvent, closeOtherPanel);
    return () =>
      window.removeEventListener(liveToolbarPanelOpenEvent, closeOtherPanel);
  }, [panelId]);

  useEffect(() => {
    if (!isOpen) return;
    const updatePosition = () => {
      if (triggerRef.current) {
        setPanelPosition(getLiveToolbarPanelPosition(triggerRef.current));
      }
    };
    const visualViewport = window.visualViewport;
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    visualViewport?.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      visualViewport?.removeEventListener("resize", updatePosition);
    };
  }, [isOpen]);

  return (
    <div className="live-toolbar-action">
      <button
        aria-controls={panelId}
        aria-expanded={isOpen}
        aria-label={isOpen ? "Close live power controls" : "Live power controls"}
        className={`live-management-toolbar__button ${isOpen ? "is-active" : ""}`}
        data-label="Power"
        ref={triggerRef}
        onClick={(event) => {
          const nextOpen = !isOpen;
          if (nextOpen) {
            window.dispatchEvent(
              new CustomEvent(liveToolbarPanelOpenEvent, { detail: panelId }),
            );
            setPanelPosition(getLiveToolbarPanelPosition(event.currentTarget));
          }
          setIsOpen(nextOpen);
        }}
        title="Open live controls"
        type="button"
      >
        <Power aria-hidden="true" size={18} />
      </button>
      {isOpen &&
        panelPosition &&
        createPortal(
          <section
            aria-labelledby={`${panelId}-title`}
            className="live-toolbar-panel live-toolbar-power-panel"
            id={panelId}
            role="dialog"
            style={panelPosition}
          >
            <header className="live-toolbar-panel__header">
              <h2 id={`${panelId}-title`}>Live controls</h2>
              <button
                aria-label="Close live power controls"
                className="live-toolbar-panel__close"
                onClick={() => setIsOpen(false)}
                type="button"
              >
                <X aria-hidden="true" size={17} />
              </button>
            </header>
            {sessionError && (
              <p className="text-xs leading-5 text-red-100" role="alert">
                Session status unavailable: {sessionError}
              </p>
            )}
            <div className="grid gap-2">
              <Button
                className="live-controls-action w-full"
                data-control="start"
                disabled={!canOperate || isLive || (!canStartSession && !canStartFromPreview)}
                onClick={() => handleAction("start")}
                type="button"
                variant="primary"
              >
                {isBusy ? (
                  <>
                    <LoaderCircle aria-hidden="true" className="animate-spin" size={15} />
                    Updating…
                  </>
                ) : (
                  <>
                    <Play aria-hidden="true" size={15} />
                    START LIVE
                  </>
                )}
              </Button>
              <Button
                className="live-controls-action w-full"
                data-control="pause"
                disabled={!canOperate || !isLive || sessionPaused}
                onClick={() => handleAction("pause")}
                type="button"
                variant="secondary"
              >
                <Pause aria-hidden="true" size={15} />
                PAUSE LIVE
              </Button>
              <Button
                className="live-controls-action w-full"
                data-control="resume"
                disabled={!canOperate || !isLive || !sessionPaused}
                onClick={() => handleAction("resume")}
                type="button"
                variant="secondary"
              >
                <Play aria-hidden="true" size={15} />
                RESUME LIVE
              </Button>
              <Button
                className="live-controls-action w-full"
                data-control="end"
                disabled={!canOperate || !isLive}
                onClick={() => handleAction("end")}
                type="button"
                variant="secondary"
              >
                <Power aria-hidden="true" size={15} />
                END LIVE
              </Button>
            </div>
            <div className="live-toolbar-panel__local-controls">
              <Button
                aria-label={
                  playerMuted
                    ? "Unmute the live dashboard preview"
                    : "Mute the live dashboard preview"
                }
                className="live-controls-action live-toolbar-panel__local-action w-full"
                data-control="mute"
                disabled={!playerReady}
                onClick={onTogglePlayerMute}
                type="button"
                variant="secondary"
              >
                {playerMuted ? (
                  <VolumeX aria-hidden="true" size={15} />
                ) : (
                  <Volume2 aria-hidden="true" size={15} />
                )}
                {playerMuted ? "Unmute Live" : "Mute Live"}
              </Button>
            </div>
          </section>,
          document.body,
        )}
    </div>
  );
}
