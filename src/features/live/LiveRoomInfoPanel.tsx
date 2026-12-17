import type { ReactNode } from "react";
import { Heart } from "lucide-react";
import { useState } from "react";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";
import daavisOriginalPhoto from "../../assets/daavis-live-original-circular-photo.webp";
import type { SharedAnnouncement, SharedLiveViewer } from "./useSharedLiveOperations";
import type { LiveActivitySnapshot } from "./sharedLiveActivity";
import { SharedLiveActivityOverlay } from "./SharedLiveActivityOverlay";
import { LiveAudiencePanel } from "../customer/components/LiveAudiencePanel";
import { LiveContactDetails } from "./LiveContactDetails";
import {
  LiveVideoOverlay,
  type LiveVideoOverlayMessage,
} from "../customer/components/LiveVideoOverlay";

type LiveRoomInfoPanelProps = {
  announcements: SharedAnnouncement[] | null;
  children: ReactNode;
  className?: string;
  liveStatus: "live" | "offline" | "checking" | "unavailable" | "ended";
  likeCount: number | null;
  likeAggregationAvailable?: boolean;
  viewerCount?: number | null;
  viewers?: readonly SharedLiveViewer[];
  roseCount?: number | null;
  overlays?: readonly LiveVideoOverlayMessage[];
  playbackLabel: string;
  profileAction?: ReactNode;
  statusMessage?: string | null;
  activitySnapshot?: LiveActivitySnapshot | null;
  onLike?: () => void | Promise<void>;
  showLikeGuidance?: boolean;
  onDismissLikeGuidance?: () => void;
};

export function LiveRoomInfoPanel({
  announcements,
  children,
  className = "",
  liveStatus,
  likeCount,
  likeAggregationAvailable = true,
  viewerCount = null,
  viewers = [],
  overlays = [],
  playbackLabel,
  profileAction,
  statusMessage,
  activitySnapshot = null,
  onLike,
  showLikeGuidance = false,
  onDismissLikeGuidance,
}: LiveRoomInfoPanelProps) {
  const [likeError, setLikeError] = useState<string | null>(null);
  const [likeBurst, setLikeBurst] = useState(0);
  const pinnedAnnouncements =
    announcements?.filter(
      (announcement) => announcement.isActive && announcement.isPinned,
    ) ?? [];
  const formattedLikeCount =
    likeCount === null
      ? "—"
      : new Intl.NumberFormat(undefined, {
          notation: "compact",
          maximumFractionDigits: 1,
        }).format(likeCount);

  const likeCountControl = onLike ? (
    <button
      aria-label={
        likeAggregationAvailable
          ? `Like this live. ${likeCount?.toLocaleString() ?? "Count unavailable"} total likes`
          : "Like this live. The total is temporarily unavailable and will retry."
      }
      className="live-room-profile__likes"
      onClick={() => {
        setLikeBurst((current) => current + 1);
        setLikeError(null);
        void Promise.resolve(onLike())
          .catch((error: unknown) =>
            setLikeError(
              normalizeUserFacingError(error, "Your like could not be sent."),
            ),
          );
      }}
      title={
        likeAggregationAvailable
          ? undefined
          : "Live like totals are temporarily unavailable. The app will retry."
      }
      type="button"
    >
      <Heart
        aria-hidden="true"
        className="live-room-profile__like-icon"
        data-live-like-exclusion
        fill="currentColor"
        size={18}
        strokeWidth={2.2}
      />
      <span>Like</span>
      <span>{formattedLikeCount}</span>
      {likeBurst > 0 && (
        <span
          aria-hidden="true"
          className="live-room-like-burst"
          key={likeBurst}
        >
          {Array.from({ length: 8 }, (_, index) => (
            <span
              className={`live-room-like-burst__heart live-room-like-burst__heart--${index}`}
              key={index}
            >
              ❤️
            </span>
          ))}
        </span>
      )}
    </button>
  ) : (
    <span
      aria-label={
        !likeAggregationAvailable
          ? "Live like total is temporarily unavailable"
          : likeCount === null
          ? "Like count loading or unavailable"
          : `${likeCount} total likes`
      }
      className="live-room-profile__likes live-room-profile__likes--static"
      role="status"
    >
      <Heart
        aria-hidden="true"
        className="live-room-profile__like-icon"
        fill="currentColor"
        size={18}
        strokeWidth={2.2}
      />
      <span>Like</span>
      <span>{formattedLikeCount}</span>
    </span>
  );

  return (
    <aside className={`live-room-info-panel ${className}`}>
      <SharedLiveActivityOverlay snapshot={activitySnapshot} />
      <header className="live-room-profile">
        <img
          alt=""
          className="live-room-profile__image"
          decoding="async"
          height={48}
          src={daavisOriginalPhoto}
          width={48}
        />
        <div className="live-room-profile__identity">
          <h2 className="font-heading text-sm font-semibold">
            <span className="live-room-profile__title">
              Premium Collections
            </span>
            {liveStatus === "live" && (
              <span
                aria-label="Live now"
                className="live-room-profile__live-indicator"
              >
                <span aria-hidden="true" />
                LIVE
              </span>
            )}
          </h2>
        </div>
        <div className="live-room-profile__stats">
          <div className="live-like-guidance-anchor">
            {likeCountControl}
            {showLikeGuidance && onLike && onDismissLikeGuidance && (
              <div className="live-like-guidance" role="status">
                <span>Tap here to like the live!</span>
                <button
                  aria-label="Dismiss Like-button hint"
                  className="live-like-guidance__dismiss"
                  onClick={onDismissLikeGuidance}
                  type="button"
                >
                  Dismiss
                </button>
                <span aria-hidden="true" className="live-like-guidance__arrow" />
              </div>
            )}
          </div>
          <LiveAudiencePanel
            likeAggregationAvailable={likeAggregationAvailable}
            viewerCount={viewerCount}
            viewers={viewers}
            showViewerSlot
          />
        </div>
        {profileAction && (
          <div className="live-room-profile__actions">
            {profileAction}
          </div>
        )}
      </header>

      <LiveContactDetails />

      {likeError && (
        <p className="live-room-like-error" role="alert">
          {likeError}
        </p>
      )}

      <span className="sr-only">Video status: {playbackLabel}</span>

      {statusMessage && liveStatus !== "offline" && (
        <p className="live-room-info-panel__status" role="status">
          {statusMessage}
        </p>
      )}

      {overlays.length > 0 && (
        <div
          aria-label="Pinned live text"
          className="live-room-pinned-text"
        >
          {overlays.map((overlay) => (
            <LiveVideoOverlay key={overlay.id} overlay={overlay} />
          ))}
        </div>
      )}

      {announcements === null || pinnedAnnouncements.length > 0 ? (
        <section
          aria-label="Pinned announcements"
          className="live-room-pinned-announcements"
        >
          {announcements === null ? (
            <p className="sr-only" role="status">
              Pinned announcements are loading.
            </p>
          ) : (
            pinnedAnnouncements.map((announcement) => (
              <article
                className="live-room-pinned-announcement"
                key={announcement.id}
              >
                <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-white/65">
                  Pinned announcement
                </p>
                <h3 className="mt-1 text-sm font-semibold text-white">
                  {announcement.title}
                </h3>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-white/85">
                  {announcement.message}
                </p>
              </article>
            ))
          )}
        </section>
      ) : null}

      <div className="live-room-info-panel__content">{children}</div>
    </aside>
  );
}
