import { Video } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "../../../components/ui/Badge";
import { LiveAudiencePanel } from "./LiveAudiencePanel";
import {
  LiveVideoOverlay,
  type LiveVideoOverlayMessage,
} from "./LiveVideoOverlay";
import {
  getYouTubePlaybackLabel,
  INITIAL_YOUTUBE_PLAYBACK,
  type YouTubePlaybackState,
} from "../../live/youtubePlayback";
import {
  YouTubeLivePlayer,
} from "../../live/YouTubeLivePlayer";

type LiveVideoPlaceholderProps = {
  children?: ReactNode;
  overlays?: readonly LiveVideoOverlayMessage[];
  videoId?: string | null;
  showAudiencePanel?: boolean;
  onPlaybackStatusChange?: (state: YouTubePlaybackState) => void;
};

export function LiveVideoPlaceholder({
  children,
  overlays = [],
  videoId = null,
  showAudiencePanel = true,
  onPlaybackStatusChange,
}: LiveVideoPlaceholderProps) {
  const [playback, setPlayback] = useState(INITIAL_YOUTUBE_PLAYBACK);

  return (
    <section
      aria-labelledby="live-video-title"
      className="customer-live-stage"
    >
      <div className="customer-live-video-frame relative overflow-hidden bg-charcoal text-white">
        {videoId ? (
          <>
            <h1 className="sr-only" id="live-video-title">
              Daavi&apos;s Live broadcast
            </h1>
            <YouTubeLivePlayer
              className="absolute inset-0 size-full"
              onStatusChange={(state) => {
                setPlayback(state);
                onPlaybackStatusChange?.(state);
              }}
              title="Daavi's Live broadcast"
              videoId={videoId}
            />
          </>
        ) : (
          <div className="absolute inset-x-0 top-[22%] grid place-items-center px-5 text-center">
            <div className="inline-flex items-center gap-2 rounded-control border border-white/15 bg-charcoal/75 px-3 py-2">
              <Video aria-hidden="true" size={18} strokeWidth={1.6} />
              <h1
                className="font-heading text-sm font-semibold tracking-tight"
                id="live-video-title"
              >
                No broadcast connected
              </h1>
            </div>
          </div>
        )}

      </div>
      <div className="customer-live-meta">
        <Badge className="bg-white text-primary">
          VIDEO{" "}
          <span className="text-muted">
            {videoId
              ? getYouTubePlaybackLabel(playback.status)
              : "NOT CONNECTED"}
          </span>
        </Badge>
        {showAudiencePanel && <LiveAudiencePanel />}
      </div>
      {overlays.length > 0 && (
        <div
          aria-label="Live announcements"
          className="customer-live-announcements"
        >
          {overlays.map((overlay) => (
            <LiveVideoOverlay key={overlay.id} overlay={overlay} />
          ))}
        </div>
      )}
      {children && (
        <div className="customer-live-comments-panel">{children}</div>
      )}
    </section>
  );
}
