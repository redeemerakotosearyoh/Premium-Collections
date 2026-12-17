import type { ReactNode } from "react";
import type {
  SharedAnnouncement,
  SharedLiveViewer,
} from "../../live/useSharedLiveOperations";
import type { LiveActivitySnapshot } from "../../live/sharedLiveActivity";
import type { LiveVideoOverlayMessage } from "./LiveVideoOverlay";
import {
  getYouTubePlaybackLabel,
  INITIAL_YOUTUBE_PLAYBACK,
  type YouTubePlaybackState,
} from "../../live/youtubePlayback";
import { useState } from "react";
import { LiveBroadcastFrame } from "../../live/LiveBroadcastFrame";
import { LiveRoomInfoPanel } from "../../live/LiveRoomInfoPanel";
import type { StreamAppearanceSettings } from "../../live/sharedLiveSessionContext";

type LiveVideoPlaceholderProps = {
  children?: ReactNode;
  announcements: SharedAnnouncement[] | null;
  liveStatus: "live" | "offline" | "checking" | "unavailable" | "ended";
  statusMessage?: string | null;
  overlays?: readonly LiveVideoOverlayMessage[];
  videoId?: string | null;
  isLiveBroadcast?: boolean;
  likeCount?: number | null;
  likeAggregationAvailable?: boolean;
  viewerCount?: number | null;
  viewers?: readonly SharedLiveViewer[];
  roseCount?: number | null;
  profileAction?: ReactNode;
  onPlaybackStatusChange?: (state: YouTubePlaybackState) => void;
  activitySnapshot?: LiveActivitySnapshot | null;
  onLike?: () => void | Promise<void>;
  showLikeGuidance?: boolean;
  onDismissLikeGuidance?: () => void;
  appearance?: StreamAppearanceSettings;
};

export function LiveVideoPlaceholder({
  children,
  announcements,
  liveStatus,
  statusMessage = null,
  overlays = [],
  videoId = null,
  isLiveBroadcast = false,
  likeCount = null,
  likeAggregationAvailable = true,
  viewerCount = null,
  viewers = [],
  roseCount = null,
  profileAction,
  onPlaybackStatusChange,
  activitySnapshot = null,
  onLike,
  showLikeGuidance = false,
  onDismissLikeGuidance,
  appearance,
}: LiveVideoPlaceholderProps) {
  const [playback, setPlayback] = useState(INITIAL_YOUTUBE_PLAYBACK);

  return (
    <section
      aria-label="Premium Collections live video"
      className="customer-live-stage"
    >
      <LiveBroadcastFrame
        appearance={appearance}
        allowPlayerReconnect={false}
        className="customer-live-video-frame"
        isLiveBroadcast={isLiveBroadcast}
        showAudioActionByDefault
        onPlaybackStatusChange={(state) => {
          setPlayback(state);
          onPlaybackStatusChange?.(state);
        }}
        placeholderMessage="Live video will appear here when connected."
        title="Premium Collections broadcast"
        videoId={videoId}
      />
      <LiveRoomInfoPanel
        announcements={announcements}
        className="customer-live-info"
        liveStatus={playback.status === "ended" ? "ended" : liveStatus}
        likeCount={likeCount}
        likeAggregationAvailable={likeAggregationAvailable}
        viewerCount={viewerCount}
        viewers={viewers}
        roseCount={roseCount}
        statusMessage={statusMessage}
        overlays={overlays}
        playbackLabel={
          videoId
            ? getYouTubePlaybackLabel(playback.status)
            : "NOT CONNECTED"
        }
        profileAction={profileAction}
        activitySnapshot={activitySnapshot}
        onLike={onLike}
        showLikeGuidance={showLikeGuidance}
        onDismissLikeGuidance={onDismissLikeGuidance}
      >
        {children}
      </LiveRoomInfoPanel>
    </section>
  );
}
