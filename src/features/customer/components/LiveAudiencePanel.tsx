import { useState } from "react";
import { Eye, Heart, X } from "lucide-react";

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
};

export function LiveAudiencePanel({
  audience = null,
}: LiveAudiencePanelProps) {
  const [isOpen, setIsOpen] = useState(false);
  const viewers = [...(audience?.viewers ?? [])].sort(
    (first, second) => second.likes - first.likes,
  );
  const viewerCount = audience ? String(audience.viewerCount) : "—";
  const likeCount = audience ? String(audience.likeCount) : "—";
  const audienceLabel = audience
    ? `${audience.viewerCount} viewers and ${audience.likeCount} likes`
    : "Live viewer and like counts unavailable";

  return (
    <aside
      aria-label="Live audience"
      className="live-audience-panel"
      data-live-like-exclusion
    >
      <button
        aria-controls="live-audience-leaderboard"
        aria-expanded={isOpen}
        aria-label={`${audienceLabel}. Open audience ranking`}
        className="inline-flex min-h-10 items-center gap-2 rounded-pill border border-white/25 bg-charcoal/15 px-3 text-sm font-semibold text-white [text-shadow:0_1px_4px_rgb(0_0_0/90%)] backdrop-blur-sm hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        onClick={() => setIsOpen((open) => !open)}
        type="button"
      >
        <span className="inline-flex items-center gap-1.5">
          <Eye aria-hidden="true" size={16} />
          {viewerCount}
        </span>
        <span aria-hidden="true" className="h-4 border-l border-white/25" />
        <span className="inline-flex items-center gap-1.5">
          <Heart
            aria-hidden="true"
            className="text-rose-300"
            size={16}
          />
          {likeCount}
        </span>
      </button>

      {isOpen && (
        <section
          aria-labelledby="live-audience-heading"
          className="live-audience-popover"
          id="live-audience-leaderboard"
          role="dialog"
        >
          <header className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2
                className="font-heading text-sm font-semibold text-white"
                id="live-audience-heading"
              >
                Viewers
              </h2>
              <p className="mt-0.5 text-xs text-white/65">
                {audience ? `${audience.viewerCount} watching` : "Viewers —"}
              </p>
            </div>
            <button
              aria-label="Close live audience details"
              className="inline-flex size-8 items-center justify-center rounded-control text-white/75 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              onClick={() => setIsOpen(false)}
              type="button"
            >
              <X aria-hidden="true" size={16} />
            </button>
          </header>

          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/80">
            Top viewers
          </h3>
          {viewers.length > 0 ? (
            <ol
              aria-label="Top viewers"
              className="live-audience-list grid max-h-56 gap-2 overflow-y-auto"
            >
              {viewers.map((viewer, index) => (
                <li
                  className="flex min-w-0 items-center gap-2"
                  key={viewer.id}
                >
                  <span className="shrink-0 text-xs font-semibold text-white/80">
                    {index + 1}.
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-white">
                    {viewer.name}
                  </span>
                  {index === 0 && (
                    <span className="inline-flex shrink-0 rounded-pill border border-white/40 px-2 py-1 text-[0.6rem] font-bold uppercase tracking-wide text-white">
                      Top viewer
                    </span>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs leading-5 text-white/70">
              Viewer names will appear when live engagement is connected.
            </p>
          )}

        </section>
      )}
    </aside>
  );
}
