import { LoaderCircle, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { YouTubeLivePlayer } from "./YouTubeLivePlayer";
import {
  INITIAL_YOUTUBE_PLAYBACK,
  type YouTubePlaybackState,
} from "./youtubePlayback";
import type { YouTubePlayer } from "./youtubeIframeApi";
import type { StreamAppearanceSettings } from "./sharedLiveSessionContext";
import {
  getBufferingRecoveryDelayMs,
  youtubeLivePlaybackPolicy,
  shouldShowBufferingRecoveryStatus,
  shouldShowInitialPlaybackOverlay,
} from "./youtubeLivePlaybackPolicy.js";

type LiveBroadcastFrameProps = {
  className: string;
  videoId: string | null;
  connectionGeneration?: number;
  readinessEpoch?: number;
  title: string;
  placeholderMessage?: string;
  maintainReadinessLease?: boolean;
  isLiveBroadcast?: boolean;
  onPlaybackStatusChange?: (
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    connectionGeneration?: number,
    readinessEpoch?: number,
  ) => void;
  onPlayerReady?: (player: YouTubePlayer | null) => void;
  allowPlayerReconnect?: boolean;
  showAudioActionByDefault?: boolean;
  appearance?: StreamAppearanceSettings;
};

export function LiveBroadcastFrame({
  className,
  videoId,
  connectionGeneration,
  readinessEpoch,
  title,
  placeholderMessage = "No YouTube broadcast is connected.",
  maintainReadinessLease = false,
  isLiveBroadcast = false,
  onPlaybackStatusChange,
  onPlayerReady,
  allowPlayerReconnect = false,
  showAudioActionByDefault = false,
  appearance,
}: LiveBroadcastFrameProps) {
  const [reportedPlayback, setReportedPlayback] = useState({
    videoId,
    state: INITIAL_YOUTUBE_PLAYBACK,
  });
  const [recovery, setRecovery] = useState({
    videoId,
    nonce: 0,
    attempts: 0,
  });
  const [bufferingRecovery, setBufferingRecovery] = useState<{
    videoId: string | null;
    attempts: number;
    lastRecoveryAt: number | null;
  }>({ videoId, attempts: 0, lastRecoveryAt: null });
  const bufferingStartedAtRef = useRef<number | null>(null);
  const playbackStatusRef = useRef<YouTubePlaybackState["status"]>("checking");
  const activeVideoIdRef = useRef(videoId);
  const playbackState =
    reportedPlayback.videoId === videoId
      ? reportedPlayback.state
      : INITIAL_YOUTUBE_PLAYBACK;
  const activeRecovery =
    recovery.videoId === videoId
      ? recovery
      : { videoId, nonce: 0, attempts: 0 };
  const activeBufferingRecovery =
    bufferingRecovery.videoId === videoId
      ? bufferingRecovery
      : { videoId, attempts: 0, lastRecoveryAt: null };
  const reconnectNonce = activeRecovery.nonce;
  const reconnectAttempts = activeRecovery.attempts;
  const playbackFailed =
    playbackState.status === "error" ||
    playbackState.status === "unavailable";
  const isWaitingForPlayback = Boolean(
    videoId &&
      shouldShowInitialPlaybackOverlay(playbackState.status),
  );
  const isBuffering = shouldShowBufferingRecoveryStatus(
    playbackState.status,
  );

  useEffect(() => {
    playbackStatusRef.current = playbackState.status;
    activeVideoIdRef.current = videoId;
  }, [playbackState.status, videoId]);

  const handleStatus = (
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    reportedConnectionGeneration?: number,
    reportedReadinessEpoch?: number,
  ) => {
    setReportedPlayback({ videoId, state });
    if (state.status !== "buffering") {
      bufferingStartedAtRef.current = null;
    }
    if (state.status === "playing") {
      setRecovery((current) =>
        current.videoId === videoId
          ? { ...current, attempts: 0 }
          : current,
      );
      setBufferingRecovery((current) => {
        const currentVideoRecovery =
          current.videoId === videoId
            ? current
            : { videoId, attempts: 0, lastRecoveryAt: null };
        return { ...currentVideoRecovery, attempts: 0 };
      });
    }
    playbackStatusRef.current = state.status;
    onPlaybackStatusChange?.(
      state,
      playerInstanceId,
      sequence,
      reportedConnectionGeneration,
      reportedReadinessEpoch,
    );
  };

  const reconnect = () => {
    if (reconnectAttempts >= 3) {
      return;
    }
    setRecovery((current) => {
      const currentVideoRecovery =
        current.videoId === videoId
          ? current
          : { videoId, nonce: 0, attempts: 0 };
      return {
        ...currentVideoRecovery,
        nonce: currentVideoRecovery.nonce + 1,
        attempts: currentVideoRecovery.attempts + 1,
      };
    });
  };

  const retryAfterFatalError = () => {
    setRecovery((current) => {
      const currentVideoRecovery =
        current.videoId === videoId
          ? current
          : { videoId, nonce: 0, attempts: 0 };
      return {
        videoId,
        nonce: currentVideoRecovery.nonce + 1,
        attempts: 0,
      };
    });
  };

  useEffect(() => {
    if (
      !allowPlayerReconnect &&
      playbackFailed &&
      reconnectAttempts < 4
    ) {
      const delay = [2_000, 4_000, 8_000, 12_000][reconnectAttempts] ?? 12_000;
      const timer = window.setTimeout(() => {
        setRecovery((current) => {
          const currentVideoRecovery =
            current.videoId === videoId
              ? current
              : { videoId, nonce: 0, attempts: 0 };
          return {
            ...currentVideoRecovery,
            nonce: currentVideoRecovery.nonce + 1,
            attempts: currentVideoRecovery.attempts + 1,
          };
        });
      }, delay);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [allowPlayerReconnect, playbackFailed, reconnectAttempts, videoId]);

  useEffect(() => {
    if (!isBuffering) {
      bufferingStartedAtRef.current = null;
      return undefined;
    }

    const now = Date.now();
    if (bufferingStartedAtRef.current === null) {
      bufferingStartedAtRef.current = now;
    }
    const bufferingDurationMs = now - bufferingStartedAtRef.current;
    const timeSinceLastRecoveryMs =
      activeBufferingRecovery.lastRecoveryAt === null
        ? null
        : now - activeBufferingRecovery.lastRecoveryAt;
    const delayMs = getBufferingRecoveryDelayMs(
      activeBufferingRecovery.attempts,
      bufferingDurationMs,
      timeSinceLastRecoveryMs,
    );
    if (delayMs === null) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      if (
        playbackStatusRef.current !== "buffering" ||
        activeVideoIdRef.current !== videoId
      ) {
        return;
      }
      const recoveredAt = Date.now();
      setBufferingRecovery((current) => {
        const currentVideoRecovery =
          current.videoId === videoId
            ? current
            : { videoId, attempts: 0, lastRecoveryAt: null };
        if (
          currentVideoRecovery.attempts >=
          youtubeLivePlaybackPolicy.maxBufferingRecoveryAttempts
        ) {
          return currentVideoRecovery;
        }
        return {
          ...currentVideoRecovery,
          attempts: currentVideoRecovery.attempts + 1,
          lastRecoveryAt: recoveredAt,
        };
      });
      setRecovery((current) => {
        const currentVideoRecovery =
          current.videoId === videoId
            ? current
            : { videoId, nonce: 0, attempts: 0 };
        return {
          ...currentVideoRecovery,
          nonce: currentVideoRecovery.nonce + 1,
        };
      });
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [
    activeBufferingRecovery.attempts,
    activeBufferingRecovery.lastRecoveryAt,
    isBuffering,
    videoId,
  ]);

  const retryAfterBufferingRecovery = () => {
    const now = Date.now();
    bufferingStartedAtRef.current = null;
    setBufferingRecovery({ videoId, attempts: 0, lastRecoveryAt: now });
    setRecovery((current) => {
      const currentVideoRecovery =
        current.videoId === videoId
          ? current
          : { videoId, nonce: 0, attempts: 0 };
      return {
        ...currentVideoRecovery,
        nonce: currentVideoRecovery.nonce + 1,
        attempts: 0,
      };
    });
  };

  return (
    <div
      className={`${className} relative overflow-hidden bg-charcoal text-white`}
    >
      {videoId ? (
        <>
          {isLiveBroadcast && (
            <div
              aria-label="Live broadcast"
              className="absolute left-3 top-3 z-40 inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-[0.65rem] font-black uppercase tracking-[0.12em] text-white shadow-soft"
            >
              <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-white" />
              LIVE
            </div>
          )}
          <YouTubeLivePlayer
            className="absolute inset-0 size-full"
            appearance={appearance}
            connectionGeneration={connectionGeneration}
            isLiveBroadcast={isLiveBroadcast}
            maintainReadinessLease={maintainReadinessLease}
            showAudioActionByDefault={showAudioActionByDefault}
            onStatusChange={handleStatus}
            readinessEpoch={readinessEpoch}
            reconnectNonce={reconnectNonce}
            onPlayerReady={onPlayerReady}
            title={title}
            videoId={videoId}
          />
          {isWaitingForPlayback && (
            <div
              className="pointer-events-none absolute inset-0 z-30 grid place-items-center bg-charcoal/75 px-6 text-center"
              role="status"
            >
              <span className="grid justify-items-center gap-3 text-sm font-medium text-white">
                <LoaderCircle
                  aria-hidden="true"
                  className="size-8 animate-spin text-[#B8E65C]"
                />
                <span>{playbackState.message}</span>
              </span>
            </div>
          )}
          {isBuffering && (
            <div
              className="pointer-events-none absolute bottom-3 left-1/2 z-40 w-[calc(100%-1.5rem)] -translate-x-1/2 rounded-control bg-charcoal/90 px-3 py-2 text-center text-xs text-white"
              role="status"
            >
              Buffering temporarily — waiting for YouTube to recover.
            </div>
          )}
          {isBuffering &&
            activeBufferingRecovery.attempts >=
              youtubeLivePlaybackPolicy.maxBufferingRecoveryAttempts && (
              <button
                aria-label="Reconnect video"
                className="absolute bottom-14 left-1/2 z-40 -translate-x-1/2 rounded-full border border-white/20 bg-charcoal px-4 py-2 text-sm font-semibold text-white shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                onClick={retryAfterBufferingRecovery}
                type="button"
              >
                Reconnect video
              </button>
            )}
          {allowPlayerReconnect &&
            playbackFailed &&
            reconnectAttempts < 3 && (
              <button
                aria-label="Reconnect video"
                className="absolute bottom-3 left-1/2 z-40 -translate-x-1/2 rounded-full border border-white/20 bg-charcoal px-4 py-2 text-sm font-semibold text-white shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                onClick={reconnect}
                type="button"
              >
                Reconnect video
              </button>
            )}
          {!allowPlayerReconnect &&
            playbackFailed &&
            reconnectAttempts < 4 && (
              <p
                className="absolute bottom-3 left-1/2 z-40 w-[calc(100%-1.5rem)] -translate-x-1/2 rounded-control bg-charcoal/90 px-3 py-2 text-center text-xs text-white"
                role="status"
              >
                Reconnecting to the live stream…
              </p>
            )}
          {!allowPlayerReconnect &&
            playbackFailed &&
            reconnectAttempts >= 4 && (
              <button
                aria-label="Retry live stream"
                className="absolute bottom-3 left-1/2 z-40 -translate-x-1/2 rounded-full bg-charcoal px-4 py-2 text-sm font-semibold text-white shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                onClick={retryAfterFatalError}
                type="button"
              >
                Retry stream
              </button>
            )}
        </>
      ) : (
        <div className="absolute inset-0 grid place-items-center px-5 text-center">
          <div className="inline-flex items-center gap-2 rounded-control border border-white/15 bg-charcoal/75 px-3 py-2">
            <Video aria-hidden="true" size={18} strokeWidth={1.6} />
            <p className="text-sm font-medium">{placeholderMessage}</p>
          </div>
        </div>
      )}
    </div>
  );
}
