import { useEffect, useRef, useState } from "react";
import {
  buildYouTubeEmbedUrl,
} from "./youtubeLiveUrl";
import {
  getYouTubePlaybackMessage,
  type YouTubePlaybackState,
} from "./youtubePlayback";
import {
  loadYouTubeIframeApi,
  type YouTubePlayer,
} from "./youtubeIframeApi";

const playerReadyTimeoutMs = 30_000;
const initialBufferingTimeoutMs = 8_000;
// For live streaming, auto-play and auto-mute are essential for good UX.
// hideControls=true enables autoplay=1 and mute=1 in the YouTube embed URL,
// ensuring the video starts automatically without requiring user interaction.
const liveStreamingHideControls = true;

type YouTubeLivePlayerProps = {
  videoId: string;
  title: string;
  className?: string;
  connectionGeneration?: number;
  readinessEpoch?: number;
  maintainReadinessLease?: boolean;
  hideControls?: boolean;
// For live streaming, auto-play and auto-mute are essential for good UX.
  playbackPaused?: boolean;
  onStatusChange?: (
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    connectionGeneration?: number,
    readinessEpoch?: number,
  ) => void;
  onPlayerReady?: (player: YouTubePlayer | null) => void;
  reconnectNonce?: number;
};

export function YouTubeLivePlayer(props: YouTubeLivePlayerProps) {
  return (
    <YouTubeLivePlayerInstance
      key={JSON.stringify([
        props.videoId,
        props.connectionGeneration ?? null,
        props.readinessEpoch ?? null,
        props.maintainReadinessLease ?? false,
        props.hideControls ?? false,
        props.reconnectNonce ?? 0,
      ])}
      {...props}
    />
  );
}

function YouTubeLivePlayerInstance({
  videoId,
  title,
  className,
  connectionGeneration,
  readinessEpoch,
  maintainReadinessLease = false,
  hideControls = true,
  playbackPaused = false,
  onStatusChange,
  onPlayerReady,
  reconnectNonce = 0,
}: YouTubeLivePlayerProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [showPlayAction, setShowPlayAction] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [playerInitialized, setPlayerInitialized] = useState(false);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const statusCallbackRef = useRef(onStatusChange);
  const playerReadyCallbackRef = useRef(onPlayerReady);

  useEffect(() => {
    statusCallbackRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    playerReadyCallbackRef.current = onPlayerReady;
  }, [onPlayerReady]);

  useEffect(() => {
    if (!playbackPaused || !playerRef.current) {
      return;
    }
    try {
      playerRef.current.pauseVideo();
    } catch (error) {
      console.warn("Could not pause the customer YouTube player.", error);
    }
  }, [playbackPaused, playerInitialized]);

  useEffect(() => {
    playerRef.current = null;
    let active = true;
    let player: YouTubePlayer | null = null;
    let playerReady = false;
    let playerFailed = false;
    let readyTimeout: number | null = null;
    let readinessHeartbeat: number | null = null;
    let sequence = 0;
    let lastReportedStatus: YouTubePlaybackState["status"] | null = null;
    let lastReportedMessage: string | null = null;
    const playerInstanceId = crypto.randomUUID();

    const reportStatus = (
      status: YouTubePlaybackState["status"],
      message = getYouTubePlaybackMessage(status),
      force = false,
    ) => {
      if (
        !force &&
        status === lastReportedStatus &&
        message === lastReportedMessage
      ) {
        return;
      }
      lastReportedStatus = status;
      lastReportedMessage = message;
      statusCallbackRef.current?.(
        { status, message },
        playerInstanceId,
        ++sequence,
        connectionGeneration,
        readinessEpoch,
      );
    };

    const clearReadyTimeout = () => {
      if (readyTimeout !== null) {
        window.clearTimeout(readyTimeout);
        readyTimeout = null;
      }
    };

    const clearReadinessHeartbeat = () => {
      if (readinessHeartbeat !== null) {
        window.clearInterval(readinessHeartbeat);
        readinessHeartbeat = null;
      }
    };

    const startReadinessHeartbeat = (
      api: Awaited<ReturnType<typeof loadYouTubeIframeApi>>,
    ) => {
      if (maintainReadinessLease && readinessHeartbeat === null) {
        readinessHeartbeat = window.setInterval(
          () => reportCurrentPlayerState(api),
          readinessHeartbeatMs,
        );
      }
    };

    const reportCurrentPlayerState = (
      api: Awaited<ReturnType<typeof loadYouTubeIframeApi>>,
    ) => {
      if (!active || !player || !playerReady) {
        return;
      }
      try {
        if (player.getVideoData().video_id !== videoId) {
          playerFailed = true;
          clearReadinessHeartbeat();
          playerReadyCallbackRef.current?.(null);
          reportStatus("error");
          return;
        }
        const state = player.getPlayerState();
        reportStatus(
          state === api.PlayerState.PLAYING
            ? "playing"
            : state === api.PlayerState.PAUSED
              ? "paused"
              : state === api.PlayerState.BUFFERING
                ? "buffering"
                : state === api.PlayerState.ENDED
                  ? "ended"
                  : "ready",
          undefined,
          true,
        );
      } catch {
        playerFailed = true;
        clearReadinessHeartbeat();
        playerReadyCallbackRef.current?.(null);
        reportStatus("error");
      }
    };

    reportStatus("checking");

    void loadYouTubeIframeApi()
      .then((api) => {
        const iframe = iframeRef.current;
        if (!active || !iframe) {
          return;
        }

        player = new api.Player(iframe, {
          events: {
            onReady: ({ target }) => {
              clearReadyTimeout();
              if (!active) {
                return;
              }
              if (!isExpectedVideo(target, videoId)) {
                playerFailed = true;
                playerReadyCallbackRef.current?.(null);
                reportStatus("error");
                return;
              }
              playerReady = true;
              playerRef.current = target;
              setPlayerInitialized(true);
              playerReadyCallbackRef.current?.(target);
              reportStatus("ready");
              try {
                target.mute();
                setIsMuted(true);
                target.playVideo();
              } catch {
                if (!hideControls) setShowPlayAction(true);
              }
              window.setTimeout(() => {
                if (!active || playerFailed) {
                  return;
                }
                // Player may still be buffering/CUED - this is normal during initialization
                // Only show play action if we've been in a non-playing state for too long
                try {
                  const currentState = target.getPlayerState();
                  if (currentState !== api.PlayerState.PLAYING) {
                    // Player is still initializing - don't setShowPlayAction yet
                  }
                } catch {
                  if (!hideControls) setShowPlayAction(true);
                }
              }, initialBufferingTimeoutMs);
              startReadinessHeartbeat(api);
            },
            onStateChange: ({ data, target }) => {
              if (!active) {
                return;
              }
              if (
                data === api.PlayerState.PLAYING &&
                !isExpectedVideo(target, videoId)
              ) {
                playerFailed = true;
                clearReadinessHeartbeat();
                playerReadyCallbackRef.current?.(null);
                reportStatus(
                  "error",
                  "YouTube loaded a different video than the saved connection.",
                );
                return;
              }
              const status =
                data === api.PlayerState.PLAYING
                  ? "playing"
                  : data === api.PlayerState.PAUSED
                    ? "paused"
                    : data === api.PlayerState.BUFFERING
                      ? "buffering"
                      : data === api.PlayerState.ENDED
                        ? "ended"
                        : "ready";
              if (status === "playing") {
                playerFailed = false;
                setShowPlayAction(false);
                playerRef.current = target;
                if (!playerReady) {
                  playerReady = true;
                  playerReadyCallbackRef.current?.(target);
                }
                startReadinessHeartbeat(api);
              }
              reportStatus(status);
            },
            onError: ({ data }) => {
              playerFailed = true;
              clearReadyTimeout();
              clearReadinessHeartbeat();
              if (!active) {
                return;
              }
              const unavailable = data === 100 || data === 101 || data === 150;
              const status = unavailable ? "unavailable" : "error";
              const message = getYouTubePlaybackMessage(status);
              console.warn("YouTube IFrame player reported an error.", {
                videoId,
                playerErrorCode: data,
              });
              if (!hideControls) {
                setShowPlayAction(true);
              }
              reportStatus(status, message);
            },
          },
        });
        if (!playerReady && !playerFailed) {
          readyTimeout = window.setTimeout(() => {
            if (!active || playerReady || playerFailed) {
              return;
            }
            // Only report error if player has been checking for too long without becoming ready
            // Allow player time to initialize (CUED -> BUFFERING -> PLAYING)
            playerFailed = true;
            reportStatus("error");
          }, playerReadyTimeoutMs);
        }
      })
      .catch(() => {
        playerFailed = true;
        clearReadyTimeout();
        if (active) {
          reportStatus("error");
        }
      });

    return () => {
      if (maintainReadinessLease) {
        reportStatus("unavailable", undefined, true);
      }
      active = false;
      clearReadyTimeout();
      clearReadinessHeartbeat();
      playerReadyCallbackRef.current?.(null);
      if (playerRef.current === player) {
        playerRef.current = null;
      }
      player?.destroy();
    };
  }, [
    connectionGeneration,
    hideControls,
    maintainReadinessLease,
    readinessEpoch,
    reconnectNonce,
    videoId,
  ]);

  const iframeUrl = buildYouTubeEmbedUrl(videoId, window.location.origin, {
    hideControls,
  });

  const playFromUserGesture = () => {
    const player = playerRef.current;
    if (!player) return;
    try {
      player.mute();
      setIsMuted(true);
      player.playVideo();
    } catch {
      setShowPlayAction(true);
    }
  };

  const unmute = () => {
    const player = playerRef.current;
    if (!player) return;
    try {
      player.unMute();
      setIsMuted(false);
    } catch {
      setShowPlayAction(true);
    }
  };

  return (
    <>
      <iframe
        className={className}
        allow="autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
        ref={iframeRef}
        referrerPolicy="strict-origin-when-cross-origin"
        src={iframeUrl}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }}
        title={title}
      />
      {showPlayAction && !hideControls && (
        <button
          className="absolute left-1/2 top-1/2 z-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-charcoal px-5 py-3 text-sm font-semibold text-white shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          onClick={playFromUserGesture}
          type="button"
        >
          Play Live Stream
        </button>
      )}
      {!hideControls && !showPlayAction && isMuted && playerInitialized && (
        <button
          className="absolute bottom-3 right-3 z-40 rounded-full bg-charcoal/90 px-3 py-2 text-xs font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          onClick={unmute}
          type="button"
        >
          Unmute
        </button>
      )}
    </>
  );
}

function isExpectedVideo(player: YouTubePlayer, videoId: string): boolean {
  try {
    return player.getVideoData().video_id === videoId;
  } catch {
    return false;
  }
}
