import { Video } from "lucide-react";
import { YouTubeLivePlayer } from "./YouTubeLivePlayer";
import type { YouTubePlaybackState } from "./youtubePlayback";
import type { YouTubePlayer } from "./youtubeIframeApi";

type LiveBroadcastFrameProps = {
  className: string;
  videoId: string | null;
  title: string;
  remotePauseState?: boolean;
  placeholderMessage?: string;
  onPlaybackStatusChange?: (state: YouTubePlaybackState) => void;
  onPlayerReady?: (player: YouTubePlayer | null) => void;
};

export function LiveBroadcastFrame({
  className,
  videoId,
  title,
  remotePauseState,
  placeholderMessage = "No YouTube broadcast is connected.",
  onPlaybackStatusChange,
  onPlayerReady,
}: LiveBroadcastFrameProps) {
  return (
    <div
      className={`${className} relative overflow-hidden bg-charcoal text-white`}
    >
      {videoId ? (
        <YouTubeLivePlayer
          className="absolute inset-0 size-full"
          remotePauseState={remotePauseState}
          onStatusChange={onPlaybackStatusChange}
          onPlayerReady={onPlayerReady}
          title={title}
          videoId={videoId}
        />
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
