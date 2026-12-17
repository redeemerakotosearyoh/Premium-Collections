import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { UsersRound, X } from "lucide-react";
import type { SharedLiveViewer } from "../../live/useSharedLiveOperations";

export type LiveAudienceMember = {
  id: string;
  name: string;
  likes: number;
};

export type LiveAudienceData = {
  viewerCount: number;
  likeCount: number;
  viewers: readonly LiveAudienceMember[];
};

type LiveAudiencePanelProps = {
  audience?: LiveAudienceData | null;
  viewerCount?: number | null;
  viewers?: readonly SharedLiveViewer[];
  likeAggregationAvailable?: boolean;
  showViewerSlot?: boolean;
};

export function LiveAudiencePanel({
  audience = null,
  viewerCount: activeViewerCount = null,
  viewers = [],
  likeAggregationAvailable = true,
  showViewerSlot = false,
}: LiveAudiencePanelProps) {
  const [isViewerListRequestedOpen, setIsViewerListRequestedOpen] =
    useState(false);
  const viewerDialogId = useId();
  const viewerTitleId = `${viewerDialogId}-title`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const viewerCount = audience?.viewerCount ?? activeViewerCount;
  const audienceLabel = viewerCount === null ? null : `${viewerCount} viewers`;
  const isViewerListOpen =
    isViewerListRequestedOpen && viewerCount !== null;

  useEffect(() => {
    if (!isViewerListOpen) return;

    const trigger = triggerRef.current;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsViewerListRequestedOpen(false);
      } else if (event.key === "Tab") {
        event.preventDefault();
        closeButtonRef.current?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    closeButtonRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      trigger?.focus();
    };
  }, [isViewerListOpen]);

  if (!audienceLabel && !showViewerSlot) return null;

  return (
    <aside
      aria-label="Live audience"
      className="live-audience-panel"
      data-live-like-exclusion
    >
      <div className="live-audience-counts inline-flex min-h-9 items-center gap-2 rounded-pill border border-white/20 bg-black/35 px-3 text-xs font-semibold text-white backdrop-blur-sm">
        {(viewerCount !== null || showViewerSlot) && (
          <button
            aria-controls={viewerCount === null ? undefined : viewerDialogId}
            aria-expanded={isViewerListOpen}
            aria-haspopup={viewerCount === null ? undefined : "dialog"}
            aria-label={
              !likeAggregationAvailable
                ? "Live viewer count and like ranking are temporarily unavailable"
                : viewerCount === null
                  ? "Viewer count is not available yet"
                  : `View ${viewerCount} current viewers and reaction ranking`
            }
            className="live-audience-viewers inline-flex min-h-8 items-center gap-1.5 rounded-pill px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            onClick={() => {
              if (viewerCount !== null) {
                setIsViewerListRequestedOpen((open) => !open);
              }
            }}
            ref={triggerRef}
            type="button"
          >
            <UsersRound aria-hidden="true" size={17} strokeWidth={2} />
            <span className="live-audience-viewer-number">
              {viewerCount === null ? "—" : viewerCount.toLocaleString()}
            </span>
            <span className="live-audience-viewer-label">
              {viewerCount === null
                ? ""
                : viewerCount === 1
                  ? "viewer"
                  : "viewers"}
            </span>
          </button>
        )}
      </div>
      {isViewerListOpen && viewerCount !== null && (
        createPortal(
          <>
            <button
              aria-hidden="true"
              className="live-viewer-ranking-backdrop"
              onClick={() => setIsViewerListRequestedOpen(false)}
              tabIndex={-1}
              type="button"
            />
            <section
              aria-labelledby={viewerTitleId}
              aria-modal="true"
              className="live-viewer-ranking"
              id={viewerDialogId}
              role="dialog"
            >
              <header className="flex items-center justify-between gap-3">
                <div>
                  <h2
                    className="font-heading text-sm font-semibold text-white"
                    id={viewerTitleId}
                  >
                    Viewers
                  </h2>
                  <p className="mt-0.5 text-[0.68rem] text-white/65">
                    Ranked by likes this session
                  </p>
                </div>
                <button
                  aria-label="Close viewer list"
                  className="grid size-9 shrink-0 place-items-center rounded-full text-white/75 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                  onClick={() => setIsViewerListRequestedOpen(false)}
                  ref={closeButtonRef}
                  type="button"
                >
                  <X aria-hidden="true" size={17} />
                </button>
              </header>
              <p className="mt-2 text-xs text-white/75">
                {viewerCount.toLocaleString()} active {viewerCount === 1 ? "viewer" : "viewers"}
              </p>
              {viewers.length === 0 ? (
                <p className="mt-3 rounded-xl bg-white/[0.06] px-3 py-3 text-xs leading-5 text-white/65">
                  Viewer names are still loading.
                </p>
              ) : (
                <ol className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                  {viewers.map((viewer) => (
                    <li
                      className={`flex items-center gap-2 rounded-xl px-2.5 py-2 ${
                        viewer.rank === 1 ? "bg-amber-300/10" : "bg-white/[0.04]"
                      }`}
                      key={`${viewer.rank}:${viewer.actorRole}:${viewer.displayName}`}
                    >
                      <span
                        aria-label={viewer.rank === 1 ? "Number one viewer" : `Rank ${viewer.rank}`}
                        className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold ${
                          viewer.rank === 1
                            ? "bg-amber-300 text-charcoal"
                            : "bg-white/10 text-white/80"
                        }`}
                      >
                        {viewer.rank}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-white">
                        {viewer.displayName}
                      </span>
                      {viewer.actorRole !== "customer" ? (
                        <span className="shrink-0 rounded-full bg-white/10 px-2 py-1 text-[0.62rem] text-white/75">
                          {viewer.actorRole === "business-owner"
                            ? "Owner"
                            : "Developer"}
                        </span>
                      ) : (
                        <span className="shrink-0 text-[0.68rem] text-white/65">
                          {viewer.likeCount.toLocaleString()} likes
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </>,
          document.body,
        )
      )}
    </aside>
  );
}
