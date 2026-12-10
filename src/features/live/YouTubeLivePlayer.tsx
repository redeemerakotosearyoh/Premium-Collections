import { useCallback, useEffect, useRef, useState } from "react";
import type { SyntheticEvent } from "react";
import {
  buildYouTubeEmbedUrl,
  getYouTubeVideoIdFromPlayerUrl,
} from "./youtubeLiveUrl";
import {
  getYouTubePlaybackMessage,
  type YouTubePlaybackState,
} from "./youtubePlayback";
import {
  loadYouTubeIframeApi,
  type YouTubePlayer,
} from "./youtubeIframeApi";
import {
  getLiveEdgeEstimate,
  youtubeLivePlaybackPolicy,
} from "./youtubeLivePlaybackPolicy.js";
import type { StreamAppearanceSettings } from "./sharedLiveSessionContext";

const playerReadyTimeoutMs = 45_000;

type YouTubeLivePlayerProps = {
  videoId: string;
  title: string;
  className?: string;
  connectionGeneration?: number;
  readinessEpoch?: number;
  maintainReadinessLease?: boolean;
  isLiveBroadcast?: boolean;
  onStatusChange?: (
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    connectionGeneration?: number,
    readinessEpoch?: number,
  ) => void;
  onPlayerReady?: (player: YouTubePlayer | null) => void;
  reconnectNonce?: number;
  showAudioActionByDefault?: boolean;
  appearance?: StreamAppearanceSettings;
};

export function YouTubeLivePlayer(props: YouTubeLivePlayerProps) {
  return <YouTubeLivePlayerInstance {...props} />;
}

function YouTubeLivePlayerInstance({
  videoId,
  title,
  className,
  connectionGeneration,
  readinessEpoch,
  maintainReadinessLease = false,
  isLiveBroadcast = false,
  onStatusChange,
  onPlayerReady,
  reconnectNonce = 0,
  showAudioActionByDefault = false,
  appearance,
}: YouTubeLivePlayerProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [playActionPlayerKey, setPlayActionPlayerKey] = useState<string | null>(
    null,
  );
  const playerKey = `${videoId}:${reconnectNonce}`;
  const showPlayAction = playActionPlayerKey === playerKey;
  const setShowPlayAction = useCallback(
    (show: boolean) => {
      setPlayActionPlayerKey(show ? playerKey : null);
    },
    [playerKey],
  );
  const playerRef = useRef<YouTubePlayer | null>(null);
  const statusCallbackRef = useRef(onStatusChange);
  const playerReadyCallbackRef = useRef(onPlayerReady);
  const readinessPropsRef = useRef({
    connectionGeneration,
    readinessEpoch,
    maintainReadinessLease,
    isLiveBroadcast,
  });

  useEffect(() => {
    readinessPropsRef.current = {
      connectionGeneration,
      readinessEpoch,
      maintainReadinessLease,
      isLiveBroadcast,
    };
  }, [
    connectionGeneration,
    readinessEpoch,
    maintainReadinessLease,
    isLiveBroadcast,
  ]);

  useEffect(() => {
    statusCallbackRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    playerReadyCallbackRef.current = onPlayerReady;
  }, [onPlayerReady]);

  useEffect(() => {
    playerRef.current = null;
    let active = true;
    let player: YouTubePlayer | null = null;
    let playerReady = false;
    let playerFailed = false;
    let readyTimeout: number | null = null;
    let readinessHeartbeat: number | null = null;
    let liveSyncInterval: number | null = null;
    let recoverOnForeground: (() => void) | null = null;
    let recoverOnOnline: (() => void) | null = null;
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
        readinessPropsRef.current.connectionGeneration,
        readinessPropsRef.current.readinessEpoch,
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

    const clearLiveSyncInterval = () => {
      if (liveSyncInterval !== null) {
        window.clearInterval(liveSyncInterval);
        liveSyncInterval = null;
      }
    };

    const reportPlaybackDiagnostics = (
      currentTime: number,
      duration: number,
      driftSeconds: number | null,
    ) => {
      const iframe = iframeRef.current;
      if (!iframe) return;
      iframe.dataset.liveEdgeDriftSeconds =
        driftSeconds === null ? "" : driftSeconds.toFixed(1);
      iframe.dataset.playerCurrentTime = Number.isFinite(currentTime)
        ? currentTime.toFixed(1)
        : "";
      iframe.dataset.playerDuration = Number.isFinite(duration)
        ? duration.toFixed(1)
        : "";
      iframe.dataset.playerInstanceId = playerInstanceId;
    };

    const recoverLivePlayback = () => {
      if (!active || !player || !playerReady) {
        return;
      }
      try {
        if (!isExpectedVideo(player, videoId)) {
          return;
        }
        const currentTime = player.getCurrentTime();
        const duration = player.getDuration();
        const estimate = getLiveEdgeEstimate(currentTime, duration);
        if (!readinessPropsRef.current.isLiveBroadcast) {
          reportPlaybackDiagnostics(
            currentTime,
            duration,
            estimate?.driftSeconds ?? null,
          );
          return;
        }
        if (!estimate) {
          reportPlaybackDiagnostics(currentTime, duration, null);
          return;
        }
        reportPlaybackDiagnostics(
          currentTime,
          duration,
          estimate.driftSeconds,
        );
      } catch (error) {
        console.warn("YouTube live playback check failed.", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        reportPlaybackDiagnostics(Number.NaN, Number.NaN, null);
      }
    };

    const startLiveSync = () => {
      if (liveSyncInterval === null) {
        liveSyncInterval = window.setInterval(
          () => recoverLivePlayback(),
          youtubeLivePlaybackPolicy.syncIntervalMs,
        );
      }
    };

    const startReadinessHeartbeat = (
      api: Awaited<ReturnType<typeof loadYouTubeIframeApi>>,
    ) => {
      if (
        readinessPropsRef.current.maintainReadinessLease &&
        readinessHeartbeat === null
      ) {
        readinessHeartbeat = window.setInterval(
          () => reportCurrentPlayerState(api),
          youtubeLivePlaybackPolicy.readinessHeartbeatMs,
        );
      }
    };

    const reportCurrentPlayerState = (
      api: Awaited<ReturnType<typeof loadYouTubeIframeApi>>,
    ) => {
      if (!active || !player || !playerReady) {
        return;
      }
      recoverLivePlayback();
      try {
        if (!isExpectedVideo(player, videoId)) {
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
        recoverOnForeground = () => {
          if (document.visibilityState === "visible") {
            recoverLivePlayback();
          }
        };
        recoverOnOnline = () => recoverLivePlayback();
        document.addEventListener("visibilitychange", recoverOnForeground);
        window.addEventListener("online", recoverOnOnline);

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
              target.getIframe().dataset.playerInstanceId = playerInstanceId;
              playerReadyCallbackRef.current?.(target);
              reportStatus("ready");
              try {
                target.unMute();
                target.setVolume(100);
                target.playVideo();
                startLiveSync();
                recoverLivePlayback();
              } catch {
                setShowPlayAction(true);
              }
              startReadinessHeartbeat(api);
            },
            onStateChange: ({ data, target }) => {
              if (!active) {
                return;
              }
              console.debug("YouTube player state transition.", {
                videoId,
                playerInstanceId,
                playerState: data,
              });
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
                try {
                  setShowPlayAction(target.isMuted());
                } catch {
                  setShowPlayAction(false);
                }
                playerRef.current = target;
                if (!playerReady) {
                  playerReady = true;
                  playerReadyCallbackRef.current?.(target);
                }
                startReadinessHeartbeat(api);
                startLiveSync();
              } else if (status === "paused") {
                setShowPlayAction(true);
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
      if (readinessPropsRef.current.maintainReadinessLease) {
        reportStatus("unavailable", undefined, true);
      }
      active = false;
      clearReadyTimeout();
      clearReadinessHeartbeat();
      clearLiveSyncInterval();
      if (recoverOnForeground) {
        document.removeEventListener("visibilitychange", recoverOnForeground);
      }
      if (recoverOnOnline) {
        window.removeEventListener("online", recoverOnOnline);
      }
      playerReadyCallbackRef.current?.(null);
      if (playerRef.current === player) {
        playerRef.current = null;
      }
      player?.destroy();
    };
  }, [reconnectNonce, setShowPlayAction, videoId]);

  const iframeUrl = buildYouTubeEmbedUrl(videoId, window.location.origin);

  const playFromUserGesture = () => {
    const player = playerRef.current;
    if (!player) return;
    try {
      player.unMute();
      player.setVolume(100);
      player.playVideo();
      setShowPlayAction(false);
    } catch {
      setShowPlayAction(true);
    }
  };

  const preventYouTubeSeekGesture = (event: SyntheticEvent) => {
    event.preventDefault();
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
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          border: 0,
          filter:
            !appearance ||
            (appearance.saturation === 100 && appearance.clarity === 100)
              ? "none"
              : `saturate(${appearance.saturation / 100}) contrast(${appearance.clarity / 100})`,
        }}
        title={title}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 z-0 touch-none"
        data-youtube-interaction-shield="true"
        onContextMenu={preventYouTubeSeekGesture}
        onDoubleClick={preventYouTubeSeekGesture}
        onDragStart={preventYouTubeSeekGesture}
        onPointerDown={preventYouTubeSeekGesture}
        onTouchMove={preventYouTubeSeekGesture}
        onTouchStart={preventYouTubeSeekGesture}
      />
      {showPlayAction && (
        <button
          aria-label={showAudioActionByDefault ? "Tap here to hear the live" : "Resume the live video"}
          className={
            showAudioActionByDefault
              ? "absolute left-1/2 top-[42%] z-40 inline-flex min-h-14 -translate-x-1/2 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[#B8E65C] px-5 py-3 text-sm font-black text-charcoal shadow-soft focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white"
              : "absolute left-1/2 top-1/2 z-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-charcoal px-5 py-3 text-sm font-semibold text-white shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          }
          onClick={playFromUserGesture}
          type="button"
        >
          {showAudioActionByDefault ? "🔊 TAP HERE TO HEAR THE LIVE" : "Resume Live Video"}
        </button>
      )}
    </>
  );
}

function isExpectedVideo(player: YouTubePlayer, videoId: string): boolean {
  try {
    return getYouTubeVideoIdFromPlayerUrl(player.getVideoUrl()) === videoId;
  } catch {
    return false;
  }
}
