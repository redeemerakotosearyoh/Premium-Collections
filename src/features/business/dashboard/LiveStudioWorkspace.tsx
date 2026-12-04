import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import {
  Pencil,
  ShieldAlert,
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
  canConfirmLiveStartFromPreview,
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
import { LiveViewerModerationWorkspace } from "../../live/LiveViewerModerationWorkspace";
import { OwnerBusinessContentPanel } from "./OwnerBusinessContentPanel";
import type { YouTubePlayer } from "../../live/youtubeIframeApi";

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
    action: "start" | "pause" | "resume" | "end",
    confirmation?: {
      operatorConfirmed: true;
      playerReady: true;
      playerStatus: "playing";
    },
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
    if (action === "start" && sessionStartBlockedReason && !confirmation) {
      setSessionActionError(sessionStartBlockedReason);
      return;
    }
    setIsUpdatingSession(true);
    try {
      if (action === "start") {
        await liveSession.startSession(getDemoSessionToken(), confirmation);
      } else if (action === "pause") {
        await liveSession.pauseSession(getDemoSessionToken());
      } else if (action === "resume") {
        await liveSession.resumeSession(getDemoSessionToken());
      } else {
        await liveSession.endSession(getDemoSessionToken());
      }
    } catch (error) {
      setSessionActionError(
        error instanceof Error
          ? error.message
          : "The Premium Collections session could not be updated.",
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
      setConnectionActionError(
        "Check the Premium Collections shopping-session status before disconnecting this stream.",
      );
      return;
    }
    if (liveSession.session?.status === "live") {
      setConnectionActionError(
        "End the active Premium Collections shopping session before disconnecting its YouTube stream.",
      );
      return;
    }
    try {
      await disconnect(getDemoSessionToken());
    } catch (error) {
      setConnectionActionError(
        error instanceof Error
          ? error.message
          : "The shared YouTube connection could not be disconnected.",
      );
    }
  };

  const handlePlaybackStatusChange = (state: YouTubePlaybackState) => {
    if (state.status === "ended" && videoId && endedVideoId.current !== videoId) {
      endedVideoId.current = videoId;
      void markEnded(getDemoSessionToken()).catch((error: unknown) => {
        setConnectionActionError(
          error instanceof Error
            ? error.message
            : "The ended broadcast status could not be shared.",
        );
      });
    }
  };

  return (
    <ConnectedLiveStudio
      key={videoId}
      isUpdatingSession={isUpdatingSession}
      canStartSession={isVerifiedLiveConnection(connection)}
      canOperatorConfirmStart={canConfirmLiveStartFromPreview(connection)}
      onSessionAction={handleSessionAction}
      onDisconnectStream={() => void handleDisconnect()}
      connectionActionError={connectionActionError ?? backendError}
      onPlaybackStatusChange={handlePlaybackStatusChange}
      session={liveSession.session}
      sessionActionError={sessionActionError}
      sessionError={liveSession.error}
      sessionLoading={liveSession.isLoading}
      videoId={videoId}
      onNavigate={onNavigate}
    />
  );
}

function ConnectedLiveStudio({
  isUpdatingSession,
  canStartSession,
  canOperatorConfirmStart,
  onSessionAction,
  onDisconnectStream,
  onNavigate,
  connectionActionError,
  onPlaybackStatusChange,
  session,
  sessionActionError,
  sessionError,
  sessionLoading,
  videoId,
}: {
  isUpdatingSession: boolean;
  canStartSession: boolean;
  canOperatorConfirmStart: boolean;
  onSessionAction: (
    action: "start" | "pause" | "resume" | "end",
    confirmation?: {
      operatorConfirmed: true;
      playerReady: true;
      playerStatus: "playing";
    },
  ) => void;
  onDisconnectStream: () => void;
  onNavigate: (path: string) => void;
  connectionActionError: string | null;
  onPlaybackStatusChange: (state: YouTubePlaybackState) => void;
  session: ReturnType<typeof useSharedLiveSession>["session"];
  sessionActionError: string | null;
  sessionError: string | null;
  sessionLoading: boolean;
  videoId: string | null;
}) {
  useVisualViewport();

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
    "overlay" | "moderation" | "stream" | "claims" | "announcements" | null
  >(null);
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
    ? "Checking the shared Premium Collections app session. Customer comments are paused."
    : sessionError || !session
      ? "The shared Premium Collections app-session status is unavailable. Customer comments are paused."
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
        error instanceof Error ? error.message : "Your like could not be sent.",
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
    panel: "overlay" | "moderation" | "stream" | "claims" | "announcements",
  ) => {
    setActivePanel((current) => (current === panel ? null : panel));
  };

  return (
    <div className="studio-live-shell bg-charcoal text-white">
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

      {(connectionActionError || sessionActionError) && (
        <p
          className="absolute inset-x-3 top-16 z-30 mx-auto max-w-xl rounded-control bg-red-950/90 px-3 py-2 text-center text-xs text-red-100"
          role="alert"
        >
          {connectionActionError ?? sessionActionError}
        </p>
      )}

      <main className={`studio-live-canvas ${activePanel ? "has-controls" : ""}`}>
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
          className={`studio-live-layout ${activePanel ? "has-controls" : ""}`}
          onClick={(event) => void handleVideoTap(event)}
        >
          <LiveBroadcastFrame
            className="studio-video-frame"
            remotePauseState={
              session?.status === "live" ? session.isPaused : undefined
            }
            onPlayerReady={handlePlayerReady}
            onPlaybackStatusChange={(state) => {
              setPlayback(state);
              onPlaybackStatusChange(state);
            }}
            placeholderMessage="Connect a YouTube Live stream to bring your broadcast into this room."
            title="YouTube Live video preview"
            videoId={videoId}
          />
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
            statusMessage={
              session?.status === "live" && session.isPaused
                ? "Live is paused."
                : null
            }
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
            onRemoveComment={async (commentId) => {
              await runContentAction(() =>
                operations.removeMessage(commentId),
              );
            }}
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
        </section>

        {activePanel && (
            <section
              aria-labelledby="studio-panel-heading"
              className="studio-controls-panel z-30 min-h-0 overflow-y-auto border border-white/10 p-4 shadow-soft"
              id="studio-controls-panel"
              role="dialog"
            >
                <header className="mb-4 flex items-center justify-between gap-3">
                  <h2
                    className="font-heading text-sm font-semibold"
                    id="studio-panel-heading"
                  >
                    {activePanel === "overlay"
                        ? "Text overlay"
                        : activePanel === "moderation"
                          ? "Viewer moderation"
                        : activePanel === "announcements"
                          ? "Announcements & business information"
                        : "Change stream"}
                  </h2>
                  <button
                    aria-label="Close settings panel"
                    className="inline-flex size-9 items-center justify-center rounded-control text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                    onClick={() => setActivePanel(null)}
                    type="button"
                  >
                    <X aria-hidden="true" size={17} />
                  </button>
                </header>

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

                {activePanel === "announcements" && (
                  operations.snapshot ? (
                    <OwnerBusinessContentPanel
                      announcements={operations.snapshot.announcements}
                      businessSettings={operations.snapshot.businessSettings}
                      isBusy={operations.isLoading || isSavingContent}
                      onSaveAnnouncement={(announcement) =>
                        runContentAction(() => operations.saveAnnouncement(announcement))
                      }
                      onDeleteAnnouncement={(id) =>
                        runContentAction(() => operations.deleteAnnouncement(id))
                      }
                      onSaveBusinessSettings={(settings) =>
                        runContentAction(() => operations.saveBusinessSettings(settings))
                      }
                    />
                  ) : (
                    <p className="text-sm text-white/65" role="status">
                      {operations.error ?? "Loading shared announcements and business information…"}
                    </p>
                  )
                )}

                {activePanel === "stream" && (
                  <>
                    <p className="text-xs leading-5 text-white/65">
                      Disconnect the shared YouTube stream only after ending the
                      Premium Collections shopping session. Disconnecting does not
                      stop the YouTube broadcast.
                    </p>
                    <Button
                      className="mt-4 w-full"
                      disabled={
                        sessionLoading ||
                        Boolean(sessionError) ||
                        session?.status === "live"
                      }
                      onClick={onDisconnectStream}
                      variant="secondary"
                    >
                      Disconnect stream
                    </Button>
                  </>
                )}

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
          </section>
        )}

        <nav
          aria-label="Studio tools"
          className="studio-tools-rail live-management-toolbar flex h-fit flex-col gap-2"
        >
          <LiveYouTubeConnectControl token={getDemoSessionToken()} />
            <button
              aria-controls="studio-controls-panel"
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
              aria-controls="studio-controls-panel"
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
            canOperatorConfirmStart={canOperatorConfirmStart}
            canStartSession={canStartSession}
            isBusy={isUpdatingSession}
            onTogglePlayerMute={handleTogglePlayerMute}
            onSessionAction={onSessionAction}
            previewPlaying={playback.status === "playing"}
            playerMuted={playerMuted}
            playerReady={playerReady}
            sessionError={sessionError}
            sessionLoading={sessionLoading}
            sessionStatus={session?.status ?? null}
            sessionPaused={session?.isPaused ?? false}
          />
        </nav>
      </main>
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
      setError(
        requestError instanceof Error
          ? requestError.message
          : "The claim could not be saved.",
      );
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

