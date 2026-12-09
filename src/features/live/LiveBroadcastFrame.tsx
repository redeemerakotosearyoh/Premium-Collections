import { Video } from "lucide-react";
import { useEffect, useState } from "react";
import { YouTubeLivePlayer } from "./YouTubeLivePlayer";
import type { YouTubePlaybackState } from "./youtubePlayback";
import type { YouTubePlayer } from "./youtubeIframeApi";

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
}: LiveBroadcastFrameProps) {
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [reconnectAttempts, setReconnectAttempts] = useState(0);
  const [playbackFailed, setPlaybackFailed] = useState(false);

  const handleStatus = (
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    reportedConnectionGeneration?: number,
    reportedReadinessEpoch?: number,
  ) => {
    setPlaybackFailed(
      state.status === "error" || state.status === "unavailable",
    );
    if (state.status === "playing") {
      setReconnectAttempts(0);
    }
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
    setReconnectAttempts((current) => current + 1);
    setReconnectNonce((current) => current + 1);
    setPlaybackFailed(false);
  };

  useEffect(() => {
    if (
      !allowPlayerReconnect &&
      playbackFailed &&
      reconnectAttempts < 4
    ) {
      const delay = [2_000, 4_000, 8_000, 12_000][reconnectAttempts] ?? 12_000;
      const timer = window.setTimeout(() => {
        setReconnectAttempts((current) => current + 1);
        setReconnectNonce((current) => current + 1);
        setPlaybackFailed(false);
      }, delay);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [allowPlayerReconnect, playbackFailed, reconnectAttempts]);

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
          {!allowPlayerReconnect && playbackFailed && (
            <p
              className="absolute bottom-3 left-1/2 z-40 w-[calc(100%-1.5rem)] -translate-x-1/2 rounded-control bg-charcoal/90 px-3 py-2 text-center text-xs text-white"
              role="status"
            >
              Reconnecting to the live stream…
            </p>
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
