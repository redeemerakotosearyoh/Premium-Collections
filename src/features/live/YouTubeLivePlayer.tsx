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

const playerReadyTimeoutMs = 30_000;
const initialBufferingTimeoutMs = 8_000;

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
    let playbackRecoveryTimer: number | null = null;
    let lastSeekAt = 0;
    let lastPlayAttemptAt = 0;
    let playRecoveryAttempts = 0;
    let pendingPlaybackRecoveryAt = 0;
    let pendingPlaybackRecoveryTime = 0;
    let playerRecoveryCount = 0;
    let bufferingSinceAt = 0;
    let lastBufferingRecoveryAt = 0;
    let bufferingRecoveryAttempts = 0;
    let seekRecoveryAttempts = 0;
    let liveEdgeRecoveryCount = 0;
    let pendingSeekAt = 0;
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

    const clearPlaybackRecoveryTimer = () => {
      if (playbackRecoveryTimer !== null) {
        window.clearTimeout(playbackRecoveryTimer);
        playbackRecoveryTimer = null;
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
      iframe.dataset.liveEdgeRecoveryCount = String(liveEdgeRecoveryCount);
      iframe.dataset.liveEdgeSeekAttempts = String(seekRecoveryAttempts);
      iframe.dataset.playerRecoveryCount = String(playerRecoveryCount);
      iframe.dataset.bufferingRecoveryAttempts = String(
        bufferingRecoveryAttempts,
      );
      iframe.dataset.playerInstanceId = playerInstanceId;
    };

    const recoverPausedPlayback = (
      api: Awaited<ReturnType<typeof loadYouTubeIframeApi>>,
    ) => {
      if (
        !active ||
        !player ||
        !playerReady ||
        playbackRecoveryTimer !== null
      ) {
        return;
      }
      let state: number;
      try {
        state = player.getPlayerState();
      } catch (error) {
        console.warn("Could not inspect YouTube playback state.", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        setShowPlayAction(true);
        return;
      }
      if (state === api.PlayerState.PLAYING) {
        clearPlaybackRecoveryTimer();
        playRecoveryAttempts = 0;
        lastPlayAttemptAt = 0;
        setShowPlayAction(false);
        return;
      }
      if (
        state !== api.PlayerState.PAUSED &&
        state !== api.PlayerState.CUED
      ) {
        return;
      }
      if (playRecoveryAttempts >= youtubeLivePlaybackPolicy.maxPlayAttempts) {
        setShowPlayAction(true);
        return;
      }

      const delay = Math.max(
        0,
        youtubeLivePlaybackPolicy.playRetryDelayMs -
          (Date.now() - lastPlayAttemptAt),
      );
      playbackRecoveryTimer = window.setTimeout(() => {
        playbackRecoveryTimer = null;
        if (!active || !player || !playerReady) return;
        try {
          const currentState = player.getPlayerState();
          if (
            currentState !== api.PlayerState.PAUSED &&
            currentState !== api.PlayerState.CUED
          ) {
            return;
          }
          playRecoveryAttempts += 1;
          lastPlayAttemptAt = Date.now();
          pendingPlaybackRecoveryAt = Date.now();
          pendingPlaybackRecoveryTime = player.getCurrentTime();
          player.playVideo();
          if (
            playRecoveryAttempts >= youtubeLivePlaybackPolicy.maxPlayAttempts
          ) {
            playbackRecoveryTimer = window.setTimeout(() => {
              playbackRecoveryTimer = null;
              if (!active || !player) return;
              try {
                const latestState = player.getPlayerState();
                if (
                  latestState === api.PlayerState.PAUSED ||
                  latestState === api.PlayerState.CUED
                ) {
                  setShowPlayAction(true);
                }
              } catch (error) {
                console.warn("YouTube playback recovery attempt failed.", {
                  errorName: error instanceof Error ? error.name : "UnknownError",
                });
                setShowPlayAction(true);
              }
            }, youtubeLivePlaybackPolicy.playRetryDelayMs);
            return;
          }
          recoverPausedPlayback(api);
        } catch {
          setShowPlayAction(true);
        }
      }, delay);
    };

    const recoverLivePlayback = (
      api: Awaited<ReturnType<typeof loadYouTubeIframeApi>>,
    ) => {
      if (!active || !player || !playerReady) {
        return;
      }
      try {
        if (!isExpectedVideo(player, videoId)) {
          return;
        }
        const state = player.getPlayerState();
        if (state === api.PlayerState.PAUSED || state === api.PlayerState.CUED) {
          recoverPausedPlayback(api);
        }
        const currentTime = player.getCurrentTime();
        const duration = player.getDuration();
        const estimate = getLiveEdgeEstimate(currentTime, duration);
        if (pendingPlaybackRecoveryAt > 0) {
          if (
            state === api.PlayerState.PLAYING &&
            currentTime > pendingPlaybackRecoveryTime + 0.5
          ) {
            playerRecoveryCount += 1;
            pendingPlaybackRecoveryAt = 0;
            playRecoveryAttempts = 0;
            lastPlayAttemptAt = 0;
            setShowPlayAction(false);
          } else if (Date.now() - pendingPlaybackRecoveryAt >= 60_000) {
            pendingPlaybackRecoveryAt = 0;
          }
        }
        if (state === api.PlayerState.BUFFERING) {
          bufferingSinceAt ||= Date.now();
          if (
            Date.now() - bufferingSinceAt >=
              youtubeLivePlaybackPolicy.bufferingRecoveryDelayMs &&
            bufferingRecoveryAttempts <
              youtubeLivePlaybackPolicy.maxBufferingRecoveryAttempts &&
            Date.now() - lastBufferingRecoveryAt >=
              youtubeLivePlaybackPolicy.bufferingRecoveryCooldownMs
          ) {
            player.playVideo();
            bufferingRecoveryAttempts += 1;
            lastBufferingRecoveryAt = Date.now();
            pendingPlaybackRecoveryAt = lastBufferingRecoveryAt;
            pendingPlaybackRecoveryTime = currentTime;
          }
        } else {
          bufferingSinceAt = 0;
          bufferingRecoveryAttempts = 0;
          lastBufferingRecoveryAt = 0;
        }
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
        if (pendingSeekAt > 0) {
          if (!estimate.isBehind) {
            liveEdgeRecoveryCount += 1;
            seekRecoveryAttempts = 0;
            pendingSeekAt = 0;
            reportPlaybackDiagnostics(
              currentTime,
              duration,
              estimate.driftSeconds,
            );
          } else if (Date.now() - pendingSeekAt < 10_000) {
            return;
          } else {
            pendingSeekAt = 0;
          }
        }
        if (!estimate.isBehind) {
          seekRecoveryAttempts = 0;
          return;
        }
        if (
          seekRecoveryAttempts < youtubeLivePlaybackPolicy.maxSeekAttempts &&
          Date.now() - lastSeekAt >= youtubeLivePlaybackPolicy.seekCooldownMs
        ) {
          player.seekTo(estimate.targetSeconds, true);
          lastSeekAt = Date.now();
          pendingSeekAt = Date.now();
          seekRecoveryAttempts += 1;
          reportPlaybackDiagnostics(
            currentTime,
            duration,
            estimate.driftSeconds,
          );
        }
      } catch (error) {
        console.warn("YouTube live playback check failed.", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        reportPlaybackDiagnostics(Number.NaN, Number.NaN, null);
      }
    };

    const startLiveSync = (
      api: Awaited<ReturnType<typeof loadYouTubeIframeApi>>,
    ) => {
      if (liveSyncInterval === null) {
        liveSyncInterval = window.setInterval(
          () => recoverLivePlayback(api),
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
      recoverLivePlayback(api);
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
              ? "buffering"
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
            recoverLivePlayback(api);
          }
        };
        recoverOnOnline = () => recoverLivePlayback(api);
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
                startLiveSync(api);
                recoverLivePlayback(api);
              } catch {
                setShowPlayAction(true);
              }
              window.setTimeout(() => {
                if (!active || playerFailed) {
                  return;
                }
                try {
                  const currentState = target.getPlayerState();
                  if (
                    currentState === api.PlayerState.PAUSED ||
                    currentState === api.PlayerState.CUED
                  ) {
                    recoverPausedPlayback(api);
                  }
                } catch {
                  setShowPlayAction(true);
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
                try {
                  setShowPlayAction(target.isMuted());
                } catch {
                  setShowPlayAction(false);
                }
                clearPlaybackRecoveryTimer();
                playRecoveryAttempts = 0;
                lastPlayAttemptAt = 0;
                seekRecoveryAttempts = 0;
                pendingSeekAt = 0;
                playerRef.current = target;
                if (!playerReady) {
                  playerReady = true;
                  playerReadyCallbackRef.current?.(target);
                }
                startReadinessHeartbeat(api);
                startLiveSync(api);
              } else if (
                data === api.PlayerState.PAUSED ||
                data === api.PlayerState.CUED
              ) {
                recoverPausedPlayback(api);
              }
              reportStatus(
                data === api.PlayerState.PAUSED ? "buffering" : status,
              );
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
      clearPlaybackRecoveryTimer();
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
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }}
        title={title}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 z-20 touch-none"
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
