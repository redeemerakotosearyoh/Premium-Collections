import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import {
  Pencil,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { useVisualViewport } from "../../../hooks/useVisualViewport";
import { CustomerCommentsPanel } from "../../customer/components/CustomerCommentsPanel";
import { LiveShareButton } from "../../customer/components/LiveShareButton";
import { setPwaUpdateDeferred } from "../../pwa/registerServiceWorker";
import { LiveBroadcastFrame } from "../../live/LiveBroadcastFrame";
import { LiveRoomInfoPanel } from "../../live/LiveRoomInfoPanel";
import { getDemoSessionToken } from "../devAuth";
import { useSharedYouTubeConnection } from "../../live/useSharedYouTubeConnection";
import { useSharedLiveSession } from "../../live/useSharedLiveSession";
import {
  canReportLivePlaybackReadiness,
  getSessionStartBlockedReason,
  isVerifiedLiveConnection,
} from "../../live/sharedYouTubeConnectionContext";
import {
  getYouTubePlaybackLabel,
  INITIAL_YOUTUBE_PLAYBACK,
  type YouTubePlaybackState,
} from "../../live/youtubePlayback";
import {
  REACTION_OPTIONS,
  type ReactionEmoji,
} from "../../customer/types";
import {
  useSharedLiveOperations,
  type SharedLiveClaim,
} from "../../live/useSharedLiveOperations";
import { SessionOverlaysWorkspace } from "../../live/SessionOverlaysWorkspace";
import {
  LivePowerControl,
  LiveYouTubeConnectControl,
} from "../../live/LiveRoomToolbarActions";
import { reportYouTubePlayerReadiness } from "../../live/youtubePlayerReadiness";
import { LiveViewerModerationWorkspace } from "../../live/LiveViewerModerationWorkspace";
import { useDashboardLivePresence } from "../../live/useDashboardLivePresence";
import { OwnerBusinessContentPanel } from "./OwnerBusinessContentPanel";
import type { YouTubePlayer } from "../../live/youtubeIframeApi";
import { LiveControlDrawer } from "../../live/LiveControlDrawer";
import {
  announceLiveControlPanel,
  useCloseWhenAnotherLiveControlPanelOpens,
} from "../../live/LiveControlPanelCoordination";
import { normalizeUserFacingError } from "../../../shared/userFacingError.js";
import { StreamAppearancePanel } from "../../live/StreamAppearancePanel";
import { DEFAULT_STREAM_APPEARANCE } from "../../live/sharedLiveSessionContext";

type LiveStudioWorkspaceProps = {
  onLogout: () => void;
  onBack: () => void;
  onNavigate: (path: string) => void;
};

export function LiveStudioWorkspace({
  onNavigate,
}: LiveStudioWorkspaceProps) {
  const {
    connection,
    error: backendError,
    disconnect,
    markEnded,
  } = useSharedYouTubeConnection();
  const liveSession = useSharedLiveSession();
  const videoId = connection?.videoId ?? null;
  const sessionStartBlockedReason =
    getSessionStartBlockedReason(connection);
  const [isUpdatingSession, setIsUpdatingSession] = useState(false);
  const [connectionActionError, setConnectionActionError] = useState<string | null>(
    null,
  );
  const endedVideoId = useRef<string | null>(null);
  const [sessionActionError, setSessionActionError] = useState<string | null>(
    null,
  );
  useEffect(() => {
    setPwaUpdateDeferred("business-studio", Boolean(videoId));
    return () => setPwaUpdateDeferred("business-studio", false);
  }, [videoId]);

  const handleSessionAction = async (
    action: "start" | "end",
  ) => {
    setSessionActionError(null);
    if (
      liveSession.isLoading ||
      liveSession.error ||
      !liveSession.session
    ) {
      setSessionActionError(
        "The Premium Collections app-session status is unavailable. Refresh it before changing the session.",
      );
      return;
    }
    if (action === "start" && sessionStartBlockedReason) {
      setSessionActionError(sessionStartBlockedReason);
      return;
    }
    setIsUpdatingSession(true);
    try {
      if (action === "start") {
        await liveSession.startSession(getDemoSessionToken());
      } else {
        await liveSession.endSession(getDemoSessionToken());
      }
    } catch (error) {
      setSessionActionError(
        normalizeUserFacingError(
          error,
          "The Premium Collections session could not be updated.",
        ),
      );
    } finally {
      setIsUpdatingSession(false);
    }
  };

  const handleDisconnect = async () => {
    setConnectionActionError(null);
    if (
      liveSession.isLoading ||
      liveSession.error ||
      !liveSession.session
    ) {
      const error = new Error(
        "Check the Premium Collections shopping-session status before disconnecting this stream.",
      );
      setConnectionActionError(error.message);
      throw error;
    }
    if (liveSession.session?.status === "live") {
      const error = new Error(
        "End the active Premium Collections shopping session before disconnecting its YouTube stream.",
      );
      setConnectionActionError(error.message);
      throw error;
    }
    try {
      await disconnect(getDemoSessionToken());
      setConnectionActionError(null);
    } catch (error) {
      const disconnectError =
        error instanceof Error
          ? error
          : new Error("The shared YouTube connection could not be disconnected.");
      setConnectionActionError(
        normalizeUserFacingError(
          disconnectError,
          "The shared YouTube connection could not be disconnected.",
        ),
      );
      throw disconnectError;
    }
  };

  const handlePlaybackStatusChange = (
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    connectionGeneration?: number,
    readinessEpoch?: number,
  ) => {
    void reportYouTubePlayerReadiness(
      getDemoSessionToken(),
      videoId,
      connectionGeneration ?? 1,
      readinessEpoch ?? 1,
      state,
      playerInstanceId,
      sequence,
    ).catch((error: unknown) =>
      setConnectionActionError(
        normalizeUserFacingError(
          error,
          "The YouTube playback status could not be shared.",
        ),
      ),
    );
    if (state.status === "ended" && videoId && endedVideoId.current !== videoId) {
      endedVideoId.current = videoId;
      void markEnded(getDemoSessionToken()).catch((error: unknown) => {
        setConnectionActionError(
          normalizeUserFacingError(
            error,
            "The ended broadcast status could not be shared.",
          ),
        );
      });
    }
  };

  return (
    <ConnectedLiveStudio
      key={videoId}
      isUpdatingSession={isUpdatingSession}
      canStartSession={isVerifiedLiveConnection(
        connection,
        liveSession.session,
      )}
      canDisconnectStream={Boolean(
        videoId &&
          liveSession.session &&
          !liveSession.isLoading &&
          !liveSession.error &&
          liveSession.session.status !== "live" &&
          !isUpdatingSession,
      )}
      onSessionAction={handleSessionAction}
      onDisconnectStream={() => handleDisconnect()}
      connectionActionError={connectionActionError ?? backendError}
      onPlaybackStatusChange={handlePlaybackStatusChange}
      connectionGeneration={connection?.connectionGeneration ?? 1}
      isLiveBroadcast={canReportLivePlaybackReadiness(
        connection,
        liveSession.session,
      )}
      session={liveSession.session}
      sessionActionError={sessionActionError}
      sessionError={liveSession.error}
      sessionLoading={liveSession.isLoading}
      videoId={videoId}
      onNavigate={onNavigate}
      onUpdateAppearance={(appearance) =>
        liveSession.updateAppearance(
          appearance,
          getDemoSessionToken(),
        )
      }
    />
  );
}

function ConnectedLiveStudio({
  isUpdatingSession,
  canStartSession,
  canDisconnectStream,
  onSessionAction,
  onDisconnectStream,
  onNavigate,
  connectionActionError,
  onPlaybackStatusChange,
  connectionGeneration,
  isLiveBroadcast,
  session,
  sessionActionError,
  sessionError,
  sessionLoading,
  videoId,
  onUpdateAppearance,
}: {
  isUpdatingSession: boolean;
  canStartSession: boolean;
  canDisconnectStream: boolean;
  onSessionAction: (action: "start" | "end") => void;
  onDisconnectStream: () => Promise<void>;
  onNavigate: (path: string) => void;
  connectionActionError: string | null;
  onPlaybackStatusChange: (
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    connectionGeneration?: number,
    readinessEpoch?: number,
  ) => void;
  connectionGeneration: number;
  isLiveBroadcast: boolean;
  session: ReturnType<typeof useSharedLiveSession>["session"];
  sessionActionError: string | null;
  sessionError: string | null;
  sessionLoading: boolean;
  videoId: string | null;
  onUpdateAppearance: (appearance: {
    saturation: number;
    clarity: number;
  }) => Promise<unknown>;
}) {
  useVisualViewport();
  const dashboardPresenceError = useDashboardLivePresence({
    sessionId: session?.sessionId ?? null,
    token: getDemoSessionToken(),
    enabled: session?.status === "live",
  });

  const [playback, setPlayback] = useState(INITIAL_YOUTUBE_PLAYBACK);
  const [tapLikeError, setTapLikeError] = useState<string | null>(null);
  const [tapHearts, setTapHearts] = useState<
    Array<{ id: number; x: number; y: number; style: CSSProperties }>
  >([]);
  const nextTapHeartId = useRef(0);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [playerMuted, setPlayerMuted] = useState(false);
  const operations = useSharedLiveOperations({
    token: getDemoSessionToken(),
  });
  const [isSavingContent, setIsSavingContent] = useState(false);
  const [activePanel, setActivePanel] = useState<
    "overlay" | "moderation" | "claims" | "announcements" | "appearance" | null
  >(null);
  const [appearanceDraft, setAppearanceDraft] = useState(
    session?.appearance ?? DEFAULT_STREAM_APPEARANCE,
  );
  const [appearanceDirty, setAppearanceDirty] = useState(false);
  const [appearanceImmersiveControl, setAppearanceImmersiveControl] =
    useState<"saturation" | "clarity" | null>(null);
  const [appearanceSaving, setAppearanceSaving] = useState(false);
  const [appearanceError, setAppearanceError] = useState<string | null>(null);
  const appearanceReturnTimer = useRef<number | null>(null);
  const panelGroupId = useId();
  const activePanelId = activePanel
    ? `${panelGroupId}-${activePanel}`
    : `${panelGroupId}-closed`;
  useCloseWhenAnotherLiveControlPanelOpens(
    activePanelId,
    activePanel !== null,
    () => setActivePanel(null),
  );
  useEffect(() => {
    if (!appearanceDirty && session?.appearance) {
      const frame = window.requestAnimationFrame(() => {
        setAppearanceDraft(session.appearance);
      });
      return () => window.cancelAnimationFrame(frame);
    }
    return undefined;
  }, [appearanceDirty, session?.appearance]);
  useEffect(
    () => () => {
      if (appearanceReturnTimer.current !== null) {
        window.clearTimeout(appearanceReturnTimer.current);
      }
    },
    [],
  );
  const comments = (operations.snapshot?.messages ?? [])
    .filter((message) => message.removedAt === null)
    .map((message) => ({
      id: message.id,
      tiktokName: message.authorName,
      message: message.message,
      createdAt: Date.parse(message.createdAt),
      isOwn: message.actorRole === "business-owner",
    }));
  const reactions = (operations.snapshot?.reactions ?? []).flatMap((reaction) =>
    isReactionEmoji(reaction.emoji)
      ? [
          {
            id: reaction.id,
            tiktokName: reaction.authorName,
            emoji: reaction.emoji,
            createdAt: Date.parse(reaction.createdAt),
            isOwn: reaction.actorRole === "business-owner",
          },
        ]
      : [],
  );
  const addComment = async (message: string) => {
    await operations.sendMessage(message);
    return true;
  };
  const isSessionVerified = Boolean(
    session && !sessionLoading && !sessionError,
  );
  const isSessionLive = isSessionVerified && session?.status === "live";
  const canShowCustomerEngagement = isSessionLive;
  const pinnedOverlays =
    isSessionLive
      ? (operations.snapshot?.sessionOverlays ?? [])
          .filter((overlay) => overlay.isActive && overlay.isPinned)
          .map((overlay) => ({
            id: `session-${overlay.id}`,
            message: overlay.message,
            position: overlay.position,
            textSize: overlay.textSize,
          }))
      : [];
  const engagementStatusMessage = sessionLoading
    ? "Checking the shared Premium Collections app session."
    : sessionError || !session
      ? "The shared Premium Collections app-session status is unavailable."
      : session.status !== "live"
        ? "Comments will open when the live room starts."
        : `The Premium Collections live room is active. ${playback.message}`;

  const handleVideoTap = async (event: MouseEvent<HTMLElement>) => {
    const target = event.target;
    if (
      !(target instanceof Element) ||
      !target.closest(".studio-video-frame") ||
      target.closest(
        "button, a, input, textarea, select, form, [role='button'], [contenteditable='true']",
      ) ||
      !isSessionLive ||
      operations.isLoading
    ) {
      return;
    }

    const hearts = Array.from({ length: 8 }, (_, index) => {
      const id = ++nextTapHeartId.current;
      return {
        id,
        x: event.clientX + (Math.random() - 0.5) * 24,
        y: event.clientY + (Math.random() - 0.5) * 18,
        style: {
          "--tap-heart-drift": `${Math.round((Math.random() - 0.5) * 90)}px`,
          "--tap-heart-delay": `${index * 45}ms`,
          "--tap-heart-scale": (0.72 + Math.random() * 0.65).toFixed(2),
        } as CSSProperties,
      };
    });
    setTapHearts((current) => [...current, ...hearts].slice(-56));
    setTapLikeError(null);
    try {
      await operations.sendLike();
    } catch (error) {
      setTapLikeError(
        normalizeUserFacingError(error, "Your like could not be sent."),
      );
    }
  };

  const handlePlayerReady = (player: YouTubePlayer | null) => {
    playerRef.current = player;
    setPlayerReady(Boolean(player));
    if (player) {
      setPlayerMuted(player.isMuted());
    }
  };

  const handleTogglePlayerMute = () => {
    const player = playerRef.current;
    if (!player) return;
    if (player.isMuted()) {
      player.unMute();
    } else {
      player.mute();
    }
    setPlayerMuted(player.isMuted());
  };

  async function runContentAction<T>(action: () => Promise<T>): Promise<T> {
    setIsSavingContent(true);
    try {
      return await action();
    } finally {
      setIsSavingContent(false);
    }
  }

  const togglePanel = (
    panel: "overlay" | "moderation" | "claims" | "announcements" | "appearance",
  ) => {
    const nextPanel = activePanel === panel ? null : panel;
    if (nextPanel) {
      announceLiveControlPanel(`${panelGroupId}-${nextPanel}`);
    }
    setActivePanel(nextPanel);
  };

  const startAppearanceAdjustment = (
    control: "saturation" | "clarity",
  ) => {
    setAppearanceImmersiveControl(control);
    if (appearanceReturnTimer.current !== null) {
      window.clearTimeout(appearanceReturnTimer.current);
      appearanceReturnTimer.current = null;
    }
  };

  const endAppearanceAdjustment = () => {
    if (appearanceReturnTimer.current !== null) {
      window.clearTimeout(appearanceReturnTimer.current);
    }
    appearanceReturnTimer.current = window.setTimeout(() => {
      setAppearanceImmersiveControl(null);
      appearanceReturnTimer.current = null;
    }, 3_000);
  };

  const updateAppearancePreview = (appearance: {
    saturation: number;
    clarity: number;
  }) => {
    setAppearanceDirty(true);
    setAppearanceError(null);
    setAppearanceDraft((current) => ({
      ...current,
      saturation: appearance.saturation,
      clarity: appearance.clarity,
    }));
  };

  const saveAppearance = async () => {
    setAppearanceSaving(true);
    setAppearanceError(null);
    try {
      await onUpdateAppearance({
        saturation: appearanceDraft.saturation,
        clarity: appearanceDraft.clarity,
      });
      setAppearanceDirty(false);
    } catch (error) {
      setAppearanceError(
        normalizeUserFacingError(
          error,
          "The stream appearance could not be saved.",
        ),
      );
    } finally {
      setAppearanceSaving(false);
    }
  };

  const discardAppearance = () => {
    const saved =
      session?.appearance ?? DEFAULT_STREAM_APPEARANCE;
    setAppearanceDraft(saved);
    setAppearanceDirty(false);
    setAppearanceError(null);
  };

  const resetAppearancePreview = () => {
    setAppearanceDirty(true);
    setAppearanceError(null);
    setAppearanceDraft((current) => ({
      ...current,
      saturation: 100,
      clarity: 100,
    }));
  };

  return (
    <div className="studio-live-shell bg-charcoal text-white">
      {!appearanceImmersiveControl && (
      <header className="studio-live-header absolute inset-x-0 top-0 z-30 flex min-h-14 items-center justify-end gap-2 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-3 sm:px-5">
        <button
          aria-label="Exit live interface"
          className="live-room-icon-button inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/45 text-white/90 backdrop-blur-md transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          onClick={() => onNavigate("/live/connect?role=business-owner")}
          title="Exit the live interface. The shopping session remains open until ended in Power controls."
          type="button"
        >
          <X aria-hidden="true" size={20} />
        </button>
      </header>
      )}

      {(connectionActionError || sessionActionError) && (
        <div
          className="absolute inset-x-3 top-16 z-30 mx-auto flex max-w-md items-start gap-2 rounded-control border border-red-200/15 bg-red-950/75 px-3 py-2 text-xs leading-4 text-red-50 shadow-soft backdrop-blur-md"
          role="alert"
        >
          <p className="min-w-0 flex-1">
            {connectionActionError ?? sessionActionError}
          </p>
        </div>
      )}
      {dashboardPresenceError && (
        <p
          className="absolute inset-x-3 top-28 z-30 mx-auto max-w-xl rounded-control bg-amber-950/90 px-3 py-2 text-center text-xs text-amber-100"
          role="alert"
        >
          {dashboardPresenceError}
        </p>
      )}

      <main className="studio-live-canvas">
        <div aria-hidden="true" className="live-tap-hearts">
          {tapHearts.map((heart, index) => (
            <span
              className={`live-tap-heart live-tap-heart--${(heart.id + index) % 4}`}
              key={heart.id}
              onAnimationEnd={() =>
                setTapHearts((current) =>
                  current.filter((item) => item.id !== heart.id),
                )
              }
              style={{ ...heart.style, left: heart.x, top: heart.y }}
            >
              ❤️
            </span>
          ))}
        </div>
        {tapLikeError && (
          <p
            className="pointer-events-none absolute bottom-5 left-3 right-3 z-50 mx-auto w-fit max-w-[calc(100%-1.5rem)] rounded-control bg-red-950/90 px-3 py-2 text-center text-sm text-white shadow-soft"
            role="alert"
          >
            {tapLikeError}
          </p>
        )}
        <section
          aria-label="Live video and customer comments"
          className={`studio-live-layout${
            appearanceImmersiveControl
              ? " stream-appearance-immersive-layout"
              : ""
          }`}
          onClick={(event) => void handleVideoTap(event)}
        >
          <LiveBroadcastFrame
            appearance={appearanceDraft}
            className="studio-video-frame"
            connectionGeneration={connectionGeneration}
            isLiveBroadcast={isLiveBroadcast}
            maintainReadinessLease
            onPlayerReady={handlePlayerReady}
            onPlaybackStatusChange={(
              state,
              playerInstanceId,
              sequence,
              reportedConnectionGeneration,
              readinessEpoch,
            ) => {
              setPlayback(state);
              onPlaybackStatusChange(
                state,
                playerInstanceId,
                sequence,
                reportedConnectionGeneration,
                readinessEpoch,
              );
            }}
            placeholderMessage="Connect a YouTube Live stream to bring your broadcast into this room."
            readinessEpoch={session?.readinessEpoch ?? 1}
            title="YouTube Live video preview"
            videoId={videoId}
          />
          {!appearanceImmersiveControl && (
          <LiveRoomInfoPanel
            announcements={operations.snapshot?.announcements ?? null}
            className="studio-comments-panel"
            liveStatus={
              playback.status === "ended"
                ? "ended"
                : sessionLoading
                ? "checking"
                : sessionError || !session
                  ? "unavailable"
                  : session.status
            }
            onLike={
              isSessionLive && !operations.isLoading
                ? () => operations.sendLike().then(() => undefined)
                : undefined
            }
            likeCount={operations.likeCount}
            viewerCount={operations.snapshot?.viewerCount ?? null}
            viewers={operations.snapshot?.viewers ?? []}
            activitySnapshot={operations.snapshot}
            statusMessage={null}
            roseCount={operations.snapshot?.roseCount ?? null}
            overlays={[
              ...pinnedOverlays,

            ]}
            playbackLabel={getYouTubePlaybackLabel(playback.status)}
          >
            {operations.error && (
              <p className="mb-2 text-sm text-red-100" role="alert">
                {operations.error}
              </p>
            )}
          <CustomerCommentsPanel
            comments={comments}
            customerName="Premium Collections"
            identityLabel="Commenting as"
            roseCount={operations.snapshot?.roseCount ?? null}
            shareControl={
              <LiveShareButton
                sessionId={session?.status === "live" ? session.sessionId : null}
                videoId={videoId}
              />
            }
            isBusy={operations.isLoading || isSavingContent}
            interactionDisabledMessage={
              canShowCustomerEngagement ? null : engagementStatusMessage
            }
            interactionHint="Comment and react as the business owner."
            showClaimHint={false}
            onSendComment={addComment}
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
          </LiveRoomInfoPanel>
          )}
        </section>

        {!appearanceImmersiveControl && (
        <nav
          aria-label="Studio tools"
          className="studio-tools-rail live-management-toolbar flex h-fit flex-col gap-2"
        >
          <LiveYouTubeConnectControl
            canDisconnect={canDisconnectStream}
            onDisconnect={onDisconnectStream}
            token={getDemoSessionToken()}
          />
            <button
              aria-controls={`${panelGroupId}-overlay`}
              aria-expanded={activePanel === "overlay"}
              aria-label={
                activePanel === "overlay"
                  ? "Close pinned live text tools"
                  : "Pinned live text"
              }
              className={`live-management-toolbar__button ${
                activePanel === "overlay" ? "is-active" : ""
              } ${isSessionLive ? "is-ready" : ""}`}
              data-label="Pin Text"
              onClick={() => togglePanel("overlay")}
              title={
                activePanel === "overlay"
                  ? "Close pinned live text tools"
                  : "Pinned live text"
              }
              type="button"
            >
              {activePanel === "overlay" ? (
                <X aria-hidden="true" size={19} />
              ) : (
                <Pencil aria-hidden="true" size={19} />
              )}
          </button>
            <button
              aria-controls={`${panelGroupId}-moderation`}
              aria-expanded={activePanel === "moderation"}
              aria-label={
                activePanel === "moderation"
                  ? "Close viewer moderation tools"
                  : "Viewer moderation"
              }
              className={`live-management-toolbar__button ${
                activePanel === "moderation" ? "is-active" : ""
              } ${isSessionLive ? "is-ready" : ""}`}
              data-label="Viewer Moderation"
              onClick={() => togglePanel("moderation")}
              title={
                activePanel === "moderation"
                  ? "Close viewer moderation tools"
                  : "Mute or block a viewer"
              }
              type="button"
            >
              {activePanel === "moderation" ? (
                <X aria-hidden="true" size={19} />
              ) : (
                <ShieldAlert aria-hidden="true" size={19} />
              )}
          </button>
          <LivePowerControl
            canStartSession={canStartSession}
            isBusy={isUpdatingSession}
            onTogglePlayerMute={handleTogglePlayerMute}
            onSessionAction={onSessionAction}
            previewPlaying={playback.status === "playing"}
            playerMuted={playerMuted}
            playerReady={playerReady}
            sessionPlaybackReady={session?.playbackReady === true}
            sessionPlaybackStatus={session?.playbackStatus ?? "unknown"}
            sessionError={sessionError}
            sessionLoading={sessionLoading}
            sessionStatus={session?.status ?? null}
          />
          <button
            aria-controls={`${panelGroupId}-appearance`}
            aria-expanded={activePanel === "appearance"}
            aria-label={
              activePanel === "appearance"
                ? "Close stream appearance"
                : "Stream Appearance"
            }
            className={`live-management-toolbar__button ${
              activePanel === "appearance" ? "is-active" : ""
            } ${isSessionLive ? "is-ready" : ""}`}
            data-label="Stream Appearance"
            onClick={() => togglePanel("appearance")}
            title="Enhance stream colours and clarity"
            type="button"
          >
            {activePanel === "appearance" ? (
              <X aria-hidden="true" size={19} />
            ) : (
              <SlidersHorizontal aria-hidden="true" size={19} />
            )}
          </button>
        </nav>
        )}
      </main>
      {appearanceImmersiveControl && (
        <div
          className="stream-appearance-immersive pointer-events-none absolute inset-x-3 bottom-5 z-50 mx-auto max-w-lg"
          role="dialog"
          aria-label={
            appearanceImmersiveControl === "saturation"
              ? "Adjust Colour Saturation"
              : "Adjust Stream Clarity"
          }
        >
          <label className="pointer-events-auto grid gap-2 rounded-control bg-charcoal/75 px-4 py-3 text-white shadow-soft backdrop-blur-sm">
            <span className="flex items-center justify-between gap-3 text-sm font-semibold">
              <span>
                {appearanceImmersiveControl === "saturation"
                  ? "Colour Saturation"
                  : "Stream Clarity"}
              </span>
              <span className="tabular-nums text-[#B8E65C]">
                {appearanceImmersiveControl === "saturation"
                  ? appearanceDraft.saturation
                  : appearanceDraft.clarity}
                %
              </span>
            </span>
            <input
              aria-label={
                appearanceImmersiveControl === "saturation"
                  ? "Colour Saturation"
                  : "Stream Clarity"
              }
              autoFocus
              className="stream-appearance-slider w-full"
              max={appearanceImmersiveControl === "saturation" ? "200" : "150"}
              min="50"
              onChange={(event) => {
                const value = Number(event.target.value);
                updateAppearancePreview(
                  appearanceImmersiveControl === "saturation"
                    ? { ...appearanceDraft, saturation: value }
                    : { ...appearanceDraft, clarity: value },
                );
              }}
              onPointerDown={() => {
                if (appearanceReturnTimer.current !== null) {
                  window.clearTimeout(appearanceReturnTimer.current);
                  appearanceReturnTimer.current = null;
                }
              }}
              onPointerUp={() =>
                endAppearanceAdjustment()
              }
              onTouchEnd={() =>
                endAppearanceAdjustment()
              }
              type="range"
              value={
                appearanceImmersiveControl === "saturation"
                  ? appearanceDraft.saturation
                  : appearanceDraft.clarity
              }
            />
          </label>
        </div>
      )}
      {activePanel && !appearanceImmersiveControl && (
        <LiveControlDrawer
          id={activePanelId}
          isOpen
          onClose={() => setActivePanel(null)}
          title={
            activePanel === "appearance"
              ? "Stream Appearance"
              : activePanel === "overlay"
              ? "Text overlay"
              : activePanel === "moderation"
                ? "Viewer moderation"
                : activePanel === "announcements"
                  ? "Announcements and business information"
                  : "Purchase claims"
          }
        >
          {activePanel === "appearance" && (
            <StreamAppearancePanel
              appearance={appearanceDraft}
              editable
              isBusy={appearanceSaving}
              error={appearanceError}
              onPreviewChange={updateAppearancePreview}
              onSave={saveAppearance}
              onDiscard={discardAppearance}
              onResetPreview={resetAppearancePreview}
              onAdjustmentStart={startAppearanceAdjustment}
              onAdjustmentEnd={endAppearanceAdjustment}
            />
          )}
          {activePanel === "overlay" && (
            <SessionOverlaysWorkspace
              sessionId={session?.sessionId ?? null}
              sessionStatus={session?.status ?? "offline"}
              overlays={operations.snapshot?.sessionOverlays ?? []}
              businessSettings={operations.snapshot?.businessSettings ?? null}
              onSave={async (message, position, textSize) => {
                await runContentAction(() =>
                  operations.setPinnedText(message, position, textSize),
                );
              }}
              isBusy={operations.isLoading || isUpdatingSession || isSavingContent}
              error={operations.error}
              dark
            />
          )}

          {activePanel === "moderation" && (
            <LiveViewerModerationWorkspace
              viewers={operations.snapshot?.viewers ?? []}
              viewerCount={operations.snapshot?.viewerCount ?? null}
              moderation={operations.snapshot?.customerModeration ?? []}
              isBusy={operations.isLoading || isSavingContent}
              error={operations.error}
              onSetModeration={async (customerId, customerName, action, enabled, muteDurationMinutes) => {
                await runContentAction(() =>
                  operations.setCustomerModeration(
                    customerId,
                    customerName,
                    action,
                    enabled,
                    muteDurationMinutes,
                  ),
                );
              }}
              dark
            />
          )}

          {activePanel === "announcements" &&
            (operations.snapshot ? (
              <OwnerBusinessContentPanel
                announcements={operations.snapshot.announcements}
                businessSettings={operations.snapshot.businessSettings}
                isBusy={operations.isLoading || isSavingContent}
                onSaveAnnouncement={(announcement) =>
                  runContentAction(() =>
                    operations.saveAnnouncement(announcement),
                  )
                }
                onDeleteAnnouncement={(id) =>
                  runContentAction(() => operations.deleteAnnouncement(id))
                }
                onSaveBusinessSettings={(settings) =>
                  runContentAction(() =>
                    operations.saveBusinessSettings(settings),
                  )
                }
              />
            ) : (
              <p className="text-sm text-white/65" role="status">
                {operations.error ??
                  "Loading shared announcements and business information…"}
              </p>
            ))}

          {activePanel === "claims" && (
            <OwnerClaimsPanel
              claims={operations.snapshot?.claims ?? []}
              historyAvailable={
                operations.snapshot?.claimStatusHistoryAvailable ?? true
              }
              onSave={(claim) =>
                operations.updateClaim(claim.id, {
                  status: claim.status,
                  garmentLabel: claim.garmentLabel,
                  size: claim.size,
                  colour: claim.colour,
                  notes: claim.notes,
                })
              }
            />
          )}
        </LiveControlDrawer>
      )}
    </div>
  );
}

function OwnerClaimsPanel({
  claims,
  historyAvailable,
  onSave,
}: {
  claims: SharedLiveClaim[];
  historyAvailable: boolean;
  onSave: (claim: SharedLiveClaim) => Promise<unknown>;
}) {
  const [drafts, setDrafts] = useState<Record<string, SharedLiveClaim>>({});
  const [error, setError] = useState<string | null>(null);
  const [savingClaimId, setSavingClaimId] = useState<string | null>(null);

  function updateDraft(claim: SharedLiveClaim, patch: Partial<SharedLiveClaim>) {
    setDrafts((current) => ({
      ...current,
      [claim.id]: { ...(current[claim.id] ?? claim), ...patch },
    }));
  }

  async function save(claim: SharedLiveClaim) {
    setError(null);
    setSavingClaimId(claim.id);
    try {
      await onSave(drafts[claim.id] ?? claim);
      setDrafts((current) => {
        const next = { ...current };
        delete next[claim.id];
        return next;
      });
    } catch (requestError) {
      setError(normalizeUserFacingError(requestError, "The claim could not be saved."));
    } finally {
      setSavingClaimId(null);
    }
  }

  return (
    <div className="grid gap-3 text-white">
      <div>
        <h3 className="font-heading text-sm font-semibold">W garment claims</h3>
        <p className="mt-1 text-xs leading-5 text-white/60">
          Claims remain available if their original comment expires.
        </p>
      </div>
      {!historyAvailable && (
        <p className="text-xs text-white/70" role="status">
          Status history is awaiting the database follow-up migration.
        </p>
      )}
      {error && <p className="text-xs text-red-100" role="alert">{error}</p>}
      {claims.length === 0 ? (
        <p className="text-xs text-white/60">No garment claims have been recorded.</p>
      ) : (
        <ul className="grid gap-3">
          {claims.map((claim) => {
            const draft = drafts[claim.id] ?? claim;
            return (
              <li className="rounded-control border border-white/10 bg-black/20 p-3" key={claim.id}>
                <p className="text-sm font-semibold">{claim.tiktokName}</p>
                <p className="mt-1 text-xs text-white/60">
                  {claim.status}
                  {claim.messageId === null
                    ? " · original comment expired"
                    : ""}
                </p>
                <select
                  aria-label={`Claim status for ${claim.tiktokName}`}
                  className="mt-3 min-h-9 w-full rounded-control border border-white/15 bg-charcoal px-2 text-xs text-white"
                  onChange={(event) =>
                    updateDraft(claim, {
                      status: event.target.value as SharedLiveClaim["status"],
                    })
                  }
                  value={draft.status}
                >
                  {["new", "noted", "labelled", "completed", "cancelled"].map(
                    (status) => <option key={status} value={status}>{status}</option>,
                  )}
                </select>
                <input
                  aria-label={`Garment label for ${claim.tiktokName}`}
                  className="mt-2 min-h-9 w-full rounded-control border border-white/15 bg-charcoal px-2 text-xs text-white placeholder:text-white/40"
                  maxLength={120}
                  onChange={(event) =>
                    updateDraft(claim, { garmentLabel: event.target.value })
                  }
                  placeholder="Garment label"
                  value={draft.garmentLabel}
                />
                <input
                  aria-label={`Size for ${claim.tiktokName}`}
                  className="mt-2 min-h-9 w-full rounded-control border border-white/15 bg-charcoal px-2 text-xs text-white placeholder:text-white/40"
                  maxLength={40}
                  onChange={(event) =>
                    updateDraft(claim, { size: event.target.value })
                  }
                  placeholder="Size"
                  value={draft.size}
                />
                <input
                  aria-label={`Colour for ${claim.tiktokName}`}
                  className="mt-2 min-h-9 w-full rounded-control border border-white/15 bg-charcoal px-2 text-xs text-white placeholder:text-white/40"
                  maxLength={60}
                  onChange={(event) =>
                    updateDraft(claim, { colour: event.target.value })
                  }
                  placeholder="Colour"
                  value={draft.colour}
                />
                <textarea
                  aria-label={`Notes for ${claim.tiktokName}`}
                  className="mt-2 min-h-16 w-full rounded-control border border-white/15 bg-charcoal px-2 py-2 text-xs text-white placeholder:text-white/40"
                  maxLength={500}
                  onChange={(event) =>
                    updateDraft(claim, { notes: event.target.value })
                  }
                  placeholder="Notes"
                  value={draft.notes}
                />
                <Button
                  className="mt-2 w-full"
                  disabled={savingClaimId === claim.id}
                  onClick={() => void save(claim)}
                  variant="secondary"
                >
                  Save claim
                </Button>
                {claim.statusHistory.length > 0 && (
                  <p className="mt-2 text-[0.65rem] leading-4 text-white/50">
                    Latest status change:{" "}
                    {claim.statusHistory[claim.statusHistory.length - 1].toStatus}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function isReactionEmoji(value: string): value is ReactionEmoji {
  return REACTION_OPTIONS.some((reaction) => reaction.emoji === value);
}

