import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { X } from "lucide-react";
import { NavigationBackButton } from "../../components/RoleAwareNavigation";
import { useVisualViewport } from "../../hooks/useVisualViewport";
import { CustomerCommentsPanel } from "./components/CustomerCommentsPanel";
import { CustomerPushNotifications } from "./components/CustomerPushNotifications";
import { LiveShareButton } from "./components/LiveShareButton";
import type { LiveVideoOverlayMessage } from "./components/LiveVideoOverlay";
import { LiveVideoPlaceholder } from "./components/LiveVideoPlaceholder";
import {
  REACTION_OPTIONS,
  type CustomerEntryDetails,
  type ReactionEmoji,
} from "./types";
import { useSharedLiveOperations } from "../live/useSharedLiveOperations";
import { useSharedLiveSession } from "../live/useSharedLiveSession";
import { useLiveRoomPresence } from "./hooks/useLiveRoomPresence";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";

type CustomerLiveRoomProps = {
  customer: CustomerEntryDetails;
  customerId: string | null;
  onExit: () => void;
  onNavigate: (path: string) => void;
  videoId: string | null;
  sessionEnded?: boolean;
  showBackButton: boolean;
  overlays?: readonly LiveVideoOverlayMessage[];
};

const completedLikeGuidance = new Set<string>();

function hasCompletedLikeGuidance(customerId: string) {
  if (completedLikeGuidance.has(customerId)) return true;
  try {
    return (
      window.localStorage.getItem(
        `premium-collections:like-guidance:v1:${customerId}`,
      ) === "complete"
    );
  } catch {
    return false;
  }
}

function rememberLikeGuidanceCompletion(customerId: string) {
  completedLikeGuidance.add(customerId);
  try {
    window.localStorage.setItem(
      `premium-collections:like-guidance:v1:${customerId}`,
      "complete",
    );
  } catch {
    return;
  }
}

export function CustomerLiveRoom({
  customer,
  customerId,
  onExit,
  videoId,
  sessionEnded = false,
  showBackButton,
  overlays = [],
}: CustomerLiveRoomProps) {
  useVisualViewport();
  const [tapLikeError, setTapLikeError] = useState<string | null>(null);
  const [exitConfirmationState, setExitConfirmationState] = useState<
    "closed" | "open" | "closing"
  >("closed");
  const exitConfirmationTimer = useRef<number | null>(null);
  const exitActionStarted = useRef(false);
  const [tapHearts, setTapHearts] = useState<
    Array<{
      id: number;
      x: number;
      y: number;
      symbol: "❤️" | "💸";
      style: CSSProperties;
    }>
  >([]);
  const nextTapHeartId = useRef(0);
  const operations = useSharedLiveOperations({ enabled: true });
  const liveSession = useSharedLiveSession();
  const isCustomerLiveSessionActive = Boolean(
    !sessionEnded && liveSession.session?.status === "live",
  );
  const canUseCustomerEngagement = Boolean(
    isCustomerLiveSessionActive,
  );
  const [showLikeGuidance, setShowLikeGuidance] = useState(() =>
    Boolean(
      customerId &&
        canUseCustomerEngagement &&
        !hasCompletedLikeGuidance(customerId),
    ),
  );

  const dismissLikeGuidance = () => {
    if (customerId) rememberLikeGuidanceCompletion(customerId);
    setShowLikeGuidance(false);
  };
  const sendCustomerLike = async () => {
    await operations.sendLike();
    dismissLikeGuidance();
  };
  const liveVideoStatusMessage = null;
  const customerEngagementStatus = sessionEnded
    ? "Daavi has ended this Premium Collections live session."
    : liveSession.session?.status === "live"
      ? "The Premium Collections live room is active."
      : liveSession.isLoading
        ? "Checking the shared Premium Collections app session."
        : liveSession.error || !liveSession.session
          ? "The shared Premium Collections app-session status is unavailable."
          : "Premium Collections is not currently live.";
  const comments = (operations.snapshot?.messages ?? [])
    .filter((message) => message.removedAt === null)
    .map((message) => ({
      id: message.id,
      tiktokName: message.authorName,
      message: message.message,
      createdAt: Date.parse(message.createdAt),
      isOwn: Boolean(customerId && message.customerId === customerId),
    }));
  const reactions = (operations.snapshot?.reactions ?? []).flatMap((reaction) =>
    isReactionEmoji(reaction.emoji)
      ? [
          {
            id: reaction.id,
            tiktokName: reaction.authorName,
            emoji: reaction.emoji,
            createdAt: Date.parse(reaction.createdAt),
            isOwn: Boolean(customerId && reaction.customerId === customerId),
          },
        ]
      : [],
  );
  const sharedOverlays =
    operations.snapshot?.session.status === "live"
      ? (operations.snapshot.sessionOverlays ?? [])
          .filter((overlay) => overlay.isActive && overlay.isPinned)
          .slice(0, 1)
          .map((overlay) => ({
            id: `session-${overlay.id}`,
            message: overlay.message,
            position: overlay.position,
            textSize: overlay.textSize,
          }))
      : [];
  const addComment = async (message: string, requestId: string) => {
    await operations.sendMessage(message, customer.tiktokName, requestId);
    return true;
  };
  const isViewerBlocked = Boolean(
    operations.snapshot?.viewerModeration?.isBlocked,
  );
  const isViewerMuted = Boolean(operations.snapshot?.viewerModeration?.isMuted);
  const handleRoomTap = async (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target;
    if (
      !(target instanceof Element) ||
      !target.closest(".customer-live-video-frame") ||
      target.closest(
        "button, a, input, textarea, select, form, [role='button'], [role='log'], [contenteditable='true'], [data-live-like-exclusion], .live-comments-overlay, .live-comment-composer, .live-interaction-row, .live-share-control, .live-room-profile, .live-room-pinned-announcements, .live-room-pinned-text, .live-video-overlay",
      ) ||
      !canUseCustomerEngagement ||
      isViewerMuted ||
      operations.isLoading
    ) {
      return;
    }

    const id = ++nextTapHeartId.current;
    const hearts = [{
      id,
      x: event.clientX + (Math.random() - 0.5) * 24,
      y: event.clientY + (Math.random() - 0.5) * 18,
      symbol: id % 2 === 1 ? "❤️" as const : "💸" as const,
      style: {
        "--tap-heart-drift": `${Math.round((Math.random() - 0.5) * 90)}px`,
        "--tap-heart-scale": (0.72 + Math.random() * 0.65).toFixed(2),
      } as CSSProperties,
    }];
    setTapHearts((current) => [...current, ...hearts].slice(-56));
    setTapLikeError(null);
    try {
      await sendCustomerLike();
    } catch (error) {
      setTapLikeError(
        normalizeUserFacingError(error, "Your like could not be sent."),
      );
    }
  };
  const presence = useLiveRoomPresence({
    customerId,
    sessionId: liveSession.session?.sessionId ?? null,
    enabled: Boolean(
      !sessionEnded &&
        liveSession.session?.status === "live" &&
        !isViewerBlocked,
    ),
  });
  const handleExit = () => {
    onExit();
    void presence.leave().catch((error: unknown) => {
      console.error(
        "Customer viewer presence could not be removed.",
        error instanceof Error ? error.name : "UnknownError",
      );
    });
  };
  const openExitConfirmation = () => {
    if (exitActionStarted.current) return;
    if (exitConfirmationTimer.current !== null) {
      window.clearTimeout(exitConfirmationTimer.current);
      exitConfirmationTimer.current = null;
    }
    setExitConfirmationState("open");
  };
  const dismissExitConfirmation = () => {
    if (exitConfirmationState !== "open") return;
    if (exitConfirmationTimer.current !== null) {
      window.clearTimeout(exitConfirmationTimer.current);
    }
    setExitConfirmationState("closing");
    exitConfirmationTimer.current = window.setTimeout(() => {
      exitConfirmationTimer.current = null;
      setExitConfirmationState("closed");
    }, 180);
  };
  const confirmExit = () => {
    if (exitActionStarted.current) return;
    exitActionStarted.current = true;
    if (exitConfirmationTimer.current !== null) {
      window.clearTimeout(exitConfirmationTimer.current);
      exitConfirmationTimer.current = null;
    }
    setExitConfirmationState("closing");
    handleExit();
  };

  useEffect(() => {
    if (exitConfirmationState !== "open") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (exitConfirmationTimer.current !== null) {
        window.clearTimeout(exitConfirmationTimer.current);
      }
      setExitConfirmationState("closing");
      exitConfirmationTimer.current = window.setTimeout(() => {
        exitConfirmationTimer.current = null;
        setExitConfirmationState("closed");
      }, 180);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [exitConfirmationState]);

  useEffect(
    () => () => {
      if (exitConfirmationTimer.current !== null) {
        window.clearTimeout(exitConfirmationTimer.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!sessionEnded) {
      return;
    }
    const timer = window.setTimeout(onExit, 1_800);
    return () => window.clearTimeout(timer);
  }, [onExit, sessionEnded]);

  if (isViewerBlocked) {
    return (
      <div className="relative grid min-h-[100svh] place-items-center bg-charcoal px-4 text-white">
        {showBackButton && (
          <div className="absolute left-4 top-4">
            <NavigationBackButton
              backLabel="Exit the live room"
              dark
              onBack={() => void handleExit()}
            />
          </div>
        )}
        <section className="w-full max-w-lg rounded-card border border-white/15 bg-white/[0.05] p-5 text-center sm:p-8">
          <h1 className="font-heading text-2xl font-semibold">
            Live room access is blocked for this session
          </h1>
          <p className="mt-3 text-sm leading-6 text-white/70">
            This block applies to Premium Collections app features only. The
            public YouTube broadcast is not controlled by this app.
          </p>
        </section>
      </div>
    );
  }

  return (
    <div
      className="customer-live-room bg-charcoal text-white"
      onClick={(event) => void handleRoomTap(event)}
    >
      <header className="customer-live-header relative z-30 bg-charcoal/90">
        <div className="mx-auto flex max-w-7xl items-center justify-end gap-2 px-3 py-2 sm:px-6 sm:py-3 lg:px-8">
          <CustomerPushNotifications variant="live-room" />
          <button
            aria-label="Leave the live"
            className="live-room-icon-button inline-flex size-11 items-center justify-center rounded-full border border-white/20 bg-black/35 text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            onClick={openExitConfirmation}
            type="button"
          >
            <X aria-hidden="true" size={16} strokeWidth={2} />
          </button>
        </div>
      </header>

      {exitConfirmationState !== "closed" && (
        <div
          aria-hidden={exitConfirmationState === "closing"}
          className={`customer-live-exit-confirmation ${
            exitConfirmationState === "closing" ? "is-closing" : "is-open"
          }`}
          onClick={dismissExitConfirmation}
        >
          <section
            aria-labelledby="customer-live-exit-title"
            aria-modal="true"
            className="customer-live-exit-confirmation__dialog"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <p className="customer-live-exit-confirmation__eyebrow">
              Premium Collections
            </p>
            <h2 id="customer-live-exit-title">
              Are you sure you want to leave the live?
            </h2>
            <div className="customer-live-exit-confirmation__actions">
              <button
                autoFocus
                className="customer-live-exit-confirmation__stay"
                disabled={exitConfirmationState === "closing"}
                onClick={dismissExitConfirmation}
                type="button"
              >
                No, Stay Live
              </button>
              <button
                className="customer-live-exit-confirmation__leave"
                disabled={exitConfirmationState === "closing"}
                onClick={confirmExit}
                type="button"
              >
                Yes, Leave
              </button>
            </div>
          </section>
        </div>
      )}

      <main className="customer-live-main">
        <div aria-hidden="true" className="live-tap-hearts">
          {tapHearts.map((heart, index) => (
            <span
              className={`live-tap-heart ${
                heart.symbol === "💸"
                  ? "live-tap-heart--money"
                  : `live-tap-heart--${(heart.id + index) % 4}`
              }`}
              key={heart.id}
              onAnimationEnd={() => setTapHearts((current) => current.filter((item) => item.id !== heart.id))}
              style={{ ...heart.style, left: heart.x, top: heart.y }}
            >
              {heart.symbol}
            </span>
          ))}
        </div>
        {tapLikeError && (
          <p
            className="pointer-events-none absolute left-3 right-3 top-16 z-50 mx-auto w-fit max-w-[calc(100%-1.5rem)] rounded-control bg-red-950/90 px-3 py-2 text-center text-sm text-white shadow-soft"
            role="alert"
          >
            {tapLikeError}
          </p>
        )}
        {presence.error && (
          <p
            className="pointer-events-none absolute left-3 right-3 top-28 z-50 mx-auto w-fit max-w-[calc(100%-1.5rem)] rounded-control bg-red-950/90 px-3 py-2 text-center text-sm text-white shadow-soft"
            role="alert"
          >
            Viewer count could not be updated: {presence.error}
          </p>
        )}
        <LiveVideoPlaceholder
          key={videoId}
          appearance={liveSession.session?.appearance}
          overlays={[...overlays, ...sharedOverlays]}
          announcements={operations.snapshot?.announcements ?? null}
          liveStatus={
            sessionEnded
              ? "ended"
              : liveSession.session?.status === "live"
                ? "live"
                : liveSession.isLoading
                  ? "checking"
                  : liveSession.error || !liveSession.session
                    ? "unavailable"
                    : liveSession.session.status
          }
          likeCount={operations.likeCount}
          likeAggregationAvailable={
            operations.snapshot?.likeAggregationAvailable ?? true
          }
          viewerCount={operations.snapshot?.viewerCount ?? null}
          viewers={operations.snapshot?.viewers ?? []}
          roseCount={operations.snapshot?.roseCount ?? null}
          activitySnapshot={operations.snapshot}
          statusMessage={
            liveVideoStatusMessage
          }
          onLike={
            canUseCustomerEngagement && !isViewerMuted && !operations.isLoading
              ? () => sendCustomerLike()
              : undefined
          }
          showLikeGuidance={showLikeGuidance}
          onDismissLikeGuidance={dismissLikeGuidance}
          videoId={videoId}
          isLiveBroadcast={Boolean(
            liveSession.session?.videoId === videoId &&
              liveSession.session.entryVerification === "youtube-confirmed",
          )}
        >
          {isCustomerLiveSessionActive ? (
            <CustomerCommentsPanel
              comments={comments}
              customerName={customer.tiktokName}
              roseCount={operations.snapshot?.roseCount ?? null}
              shareControl={
                <LiveShareButton
                  sessionId={
                    liveSession.session?.status === "live"
                      ? liveSession.session.sessionId
                      : null
                  }
                  videoId={videoId}
                />
              }
              onSendComment={addComment}
              isMuted={isViewerMuted}
              isBusy={operations.isLoading}
              interactionDisabledMessage={
                canUseCustomerEngagement ? null : customerEngagementStatus
              }
              hasOlderComments={operations.hasOlderMessages}
              isLoadingOlderComments={operations.isLoadingOlderMessages}
              olderCommentsError={operations.olderMessagesError}
              onLoadOlderComments={operations.loadOlderMessages}
              previewLabel={
                operations.error
                  ? "Sync unavailable"
                  : operations.snapshot?.persistenceMode === "supabase"
                    ? "Shared"
                    : "Local backend"
              }
              reactions={reactions}
            />
          ) : (
            <p
              className="rounded-control border border-white/15 bg-charcoal/90 px-4 py-3 text-sm leading-5 text-white"
              role="status"
            >
              {customerEngagementStatus}
            </p>
          )}
        </LiveVideoPlaceholder>
      </main>
    </div>
  );
}

function isReactionEmoji(value: string): value is ReactionEmoji {
  return REACTION_OPTIONS.some((reaction) => reaction.emoji === value);
}
