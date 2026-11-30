import { useEffect, useRef, useState } from "react";
import {
  Link2,
  LoaderCircle,
  LogOut,
  Megaphone,
  Pause,
  Play,
  Square,
  SlidersHorizontal,
  Tag,
  Type,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { useVisualViewport } from "../../../hooks/useVisualViewport";
import { CustomerCommentsPanel } from "../../customer/components/CustomerCommentsPanel";
import { LiveAudiencePanel } from "../../customer/components/LiveAudiencePanel";
import { LiveShareButton } from "../../customer/components/LiveShareButton";
import { setPwaUpdateDeferred } from "../../pwa/registerServiceWorker";
import { getDemoSessionToken } from "../devAuth";
import { useSharedYouTubeConnection } from "../../live/useSharedYouTubeConnection";
import { useSharedLiveSession } from "../../live/useSharedLiveSession";
import {
  getYouTubePlaybackLabel,
  INITIAL_YOUTUBE_PLAYBACK,
  type YouTubePlaybackState,
} from "../../live/youtubePlayback";
import { YouTubeLivePlayer } from "../../live/YouTubeLivePlayer";
import {
  REACTION_OPTIONS,
  type ReactionEmoji,
} from "../../customer/types";
import {
  useSharedLiveOperations,
  type SharedLiveClaim,
} from "../../live/useSharedLiveOperations";
import { SessionOverlaysWorkspace } from "../../live/SessionOverlaysWorkspace";
import { OwnerBusinessContentPanel } from "./OwnerBusinessContentPanel";

type LiveStudioWorkspaceProps = {
  onLogout: () => void;
};

const viewerControls = [
  { label: "Pause all viewers", icon: Pause },
  { label: "Resume all viewers", icon: Play },
  { label: "Mute all viewers", icon: VolumeX },
  { label: "Unmute all viewers", icon: Volume2 },
];

export function LiveStudioWorkspace({
  onLogout,
}: LiveStudioWorkspaceProps) {
  const {
    connection,
    error: backendError,
    isLoading,
    refresh,
    disconnect,
    markEnded,
  } = useSharedYouTubeConnection();
  const liveSession = useSharedLiveSession();
  const videoId = connection?.videoId ?? null;
  const [isUpdatingSession, setIsUpdatingSession] = useState(false);
  const [connectionActionError, setConnectionActionError] = useState<string | null>(
    null,
  );
  const endedVideoId = useRef<string | null>(null);
  const [sessionActionError, setSessionActionError] = useState<string | null>(
    null,
  );
  const [sessionActionMessage, setSessionActionMessage] = useState<
    string | null
  >(null);
  useEffect(() => {
    setPwaUpdateDeferred("business-studio", Boolean(videoId));
    return () => setPwaUpdateDeferred("business-studio", false);
  }, [videoId]);

  const handleToggleSession = async () => {
    setSessionActionError(null);
    setSessionActionMessage(null);
    if (
      liveSession.isLoading ||
      liveSession.error ||
      !liveSession.session
    ) {
      setSessionActionError(
        "The Daavi's Live app-session status is unavailable. Refresh it before changing the session.",
      );
      return;
    }
    if (liveSession.session.status !== "live" && !videoId) {
      setSessionActionError(
        "Connect the shared YouTube video before starting the Daavi's Live app session.",
      );
      return;
    }
    setIsUpdatingSession(true);
    try {
      const result =
        liveSession.session?.status === "live"
          ? await liveSession.endSession(getDemoSessionToken())
          : await liveSession.startSession(getDemoSessionToken());
      setSessionActionMessage(
        result.session.status === "live"
          ? "Daavi's Live app session is now active."
          : "Daavi's Live app session has ended. The YouTube broadcast was not stopped.",
      );
    } catch (error) {
      setSessionActionError(
        error instanceof Error
          ? error.message
          : "The Daavi's Live session could not be updated.",
      );
    } finally {
      setIsUpdatingSession(false);
    }
  };

  const handleDisconnect = async () => {
    setConnectionActionError(null);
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

  if (isLoading) {
    return (
      <YouTubeConnectionStatusScreen
        isLoading
        onLogout={onLogout}
        onRetry={() => void refresh()}
      />
    );
  }

  if (backendError) {
    return (
      <YouTubeConnectionStatusScreen
        error={backendError}
        onLogout={onLogout}
        onRetry={() => void refresh()}
      />
    );
  }

  if (!connection || connection.status !== "live" || !connection.verifiedAt) {
    return (
      <YouTubeConnectionStatusScreen
        error="No backend-verified active broadcast is available."
        onLogout={onLogout}
        onRetry={() => void refresh()}
      />
    );
  }

  return (
    <ConnectedLiveStudio
      key={videoId}
      isUpdatingSession={isUpdatingSession}
      onToggleSession={handleToggleSession}
      onDisconnectStream={() => void handleDisconnect()}
      onLogout={onLogout}
      connectionActionError={connectionActionError}
      onPlaybackStatusChange={handlePlaybackStatusChange}
      session={liveSession.session}
      sessionActionError={sessionActionError}
      sessionActionMessage={sessionActionMessage}
      sessionError={liveSession.error}
      sessionLoading={liveSession.isLoading}
      videoId={videoId}
    />
  );
}

function YouTubeConnectionStatusScreen({
  error,
  isLoading = false,
  onLogout,
  onRetry,
}: {
  error?: string;
  isLoading?: boolean;
  onLogout: () => void;
  onRetry: () => void;
}) {
  return (
    <div className="flex min-h-[100svh] flex-col bg-canvas text-primary">
      <header className="flex min-h-16 items-center justify-between border-b border-border bg-white px-4 sm:px-6">
        <p className="font-heading text-sm font-bold tracking-tight">
          Daavi&apos;s Live <span className="font-normal text-muted">/ Studio</span>
        </p>
        <button
          aria-label="Sign out of business dashboard"
          className="inline-flex size-11 items-center justify-center rounded-control text-muted transition-colors hover:bg-soft-grey hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
          onClick={onLogout}
          type="button"
        >
          <LogOut aria-hidden="true" size={18} />
        </button>
      </header>
      <main className="grid flex-1 place-items-center px-4 py-10">
        <section
          aria-labelledby="youtube-check-heading"
          className="w-full max-w-lg rounded-card border border-border bg-white p-5 shadow-soft sm:p-8"
        >
          <h1
            className="font-heading text-2xl font-semibold tracking-tight"
            id="youtube-check-heading"
          >
            {isLoading
              ? "Checking the shared YouTube connection"
              : "YouTube connection status unavailable"}
          </h1>
          <p className="mt-3 text-sm leading-6 text-secondary" role="status">
            {isLoading
              ? "The dashboard is verifying the saved connection. Live controls will remain hidden until the shared status is confirmed."
              : `The saved connection could not be verified: ${error}`}
          </p>
          {!isLoading && (
            <Button className="mt-5 w-full" onClick={onRetry} variant="secondary">
              Retry connection check
            </Button>
          )}
        </section>
      </main>
    </div>
  );
}

function ConnectedLiveStudio({
  isUpdatingSession,
  onToggleSession,
  onDisconnectStream,
  onLogout,
  connectionActionError,
  onPlaybackStatusChange,
  session,
  sessionActionError,
  sessionActionMessage,
  sessionError,
  sessionLoading,
  videoId,
}: {
  isUpdatingSession: boolean;
  onToggleSession: () => void;
  onDisconnectStream: () => void;
  onLogout: () => void;
  connectionActionError: string | null;
  onPlaybackStatusChange: (state: YouTubePlaybackState) => void;
  session: ReturnType<typeof useSharedLiveSession>["session"];
  sessionActionError: string | null;
  sessionActionMessage: string | null;
  sessionError: string | null;
  sessionLoading: boolean;
  videoId: string | null;
}) {
  useVisualViewport();

  const [playback, setPlayback] = useState(INITIAL_YOUTUBE_PLAYBACK);
  const operations = useSharedLiveOperations({
    token: getDemoSessionToken(),
  });
  const [isSavingContent, setIsSavingContent] = useState(false);
  const [activePanel, setActivePanel] = useState<
    "playback" | "overlay" | "stream" | "claims" | "announcements" | null
  >(null);
  const comments = (operations.snapshot?.messages ?? []).map((message) => ({
    id: message.id,
    tiktokName: message.authorName,
    message: message.message,
    createdAt: Date.parse(message.createdAt),
    isOwn: false,
  }));
  const reactions = (operations.snapshot?.reactions ?? []).flatMap((reaction) =>
    isReactionEmoji(reaction.emoji)
      ? [
          {
            id: reaction.id,
            tiktokName: reaction.authorName,
            emoji: reaction.emoji,
            createdAt: Date.parse(reaction.createdAt),
            isOwn: false,
          },
        ]
      : [],
  );
  const addComment = async (message: string) => {
    await operations.sendMessage(message);
    return true;
  };
  const addReaction = (emoji: ReactionEmoji) =>
    operations.sendReaction(emoji).then(() => undefined);
  const isSessionVerified = Boolean(
    session && !sessionLoading && !sessionError,
  );
  const isSessionLive =
    isSessionVerified && session?.status === "live";
  const canShowCustomerEngagement =
    isSessionLive && playback.status === "playing";
  const engagementStatusMessage = sessionLoading
    ? "Checking the shared Daavi's Live app session. Customer comments are paused."
    : sessionError || !session
      ? "The shared Daavi's Live app-session status is unavailable. Customer comments are paused."
      : session.status !== "live"
        ? "The Daavi's Live app session is offline. Customer comments are paused."
        : `${playback.message} Customer comments are paused until video playback is available.`;

  async function runContentAction<T>(action: () => Promise<T>): Promise<T> {
    setIsSavingContent(true);
    try {
      return await action();
    } finally {
      setIsSavingContent(false);
    }
  }

  const togglePanel = (
    panel: "playback" | "overlay" | "stream" | "claims" | "announcements",
  ) => {
    setActivePanel((current) => (current === panel ? null : panel));
  };

  return (
    <div className="studio-live-shell bg-charcoal text-white">
      <header className="absolute inset-x-0 top-0 z-30 flex min-h-14 items-center justify-between bg-gradient-to-b from-black/80 via-black/40 to-transparent px-3 sm:px-5">
        <p className="font-heading text-sm font-semibold tracking-tight">
          Daavi&apos;s Live <span className="font-normal text-white/60">/ Studio</span>
        </p>
        <div className="flex items-center gap-2">
          <span
            aria-label={`Daavi's Live session status: ${
              !isSessionVerified
                ? "unavailable"
                : isSessionLive
                  ? "active"
                  : "offline"
            }`}
            aria-live="polite"
            className={`rounded-pill px-2 py-1 text-[0.6rem] font-semibold uppercase tracking-wide sm:px-2.5 sm:text-[0.65rem] ${
              isSessionLive
                ? "bg-red-500/20 text-red-100"
                : "bg-white/10 text-white/70"
            }`}
          >
            {sessionLoading
              ? "Checking session"
              : !isSessionVerified
                ? "Status unavailable"
                : isSessionLive
                  ? "APP SESSION ACTIVE"
                  : "OFFLINE"}
          </span>
          <button
            aria-label={
              !isSessionVerified
                ? "Daavi's Live session status unavailable"
                : isSessionLive
                  ? "End Daavi's Live app session"
                  : "Start Daavi's Live app session"
            }
            className="inline-flex min-h-9 items-center gap-1.5 rounded-control bg-white px-2 text-xs font-semibold text-charcoal transition-colors hover:bg-white/85 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 sm:px-3"
            disabled={
              isUpdatingSession ||
              sessionLoading ||
              Boolean(sessionError) ||
              !session ||
              (session.status !== "live" && !videoId)
            }
            onClick={onToggleSession}
            title={
              "Controls the Daavi's Live app session only; it does not start or stop YouTube."
            }
            type="button"
          >
            {isUpdatingSession ? (
              <LoaderCircle aria-hidden="true" className="animate-spin" size={14} />
            ) : isSessionLive ? (
              <Square aria-hidden="true" size={13} />
            ) : (
              <Play aria-hidden="true" size={14} />
            )}
            <span className="hidden sm:inline">
              {!isSessionVerified
                ? "Status unavailable"
                : isSessionLive
                  ? "End app session"
                  : "Start app session"}
            </span>
          </button>
          <LiveShareButton videoId={videoId} />
          {videoId && (
            <span className="hidden text-[0.6rem] font-medium text-white/70 sm:inline">
              YouTube · {getYouTubePlaybackLabel(playback.status)}
            </span>
          )}
          <button
            aria-label="Sign out of business dashboard"
            className="inline-flex size-10 items-center justify-center rounded-control text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            onClick={onLogout}
            type="button"
          >
            <LogOut aria-hidden="true" size={17} />
          </button>
        </div>
      </header>

      {(connectionActionError || sessionActionError || sessionActionMessage) && (
        <p
          className={`absolute inset-x-3 top-16 z-30 mx-auto max-w-xl rounded-control px-3 py-2 text-center text-xs ${
            connectionActionError || sessionActionError
              ? "bg-red-950/90 text-red-100"
              : "bg-white/95 text-charcoal"
          }`}
          role={connectionActionError || sessionActionError ? "alert" : "status"}
        >
          {connectionActionError ?? sessionActionError ?? sessionActionMessage}
        </p>
      )}

      <main className="studio-live-canvas">
        <section
          aria-label="Live video and customer comments"
          className="studio-live-layout"
        >
          <div className="studio-video-frame relative overflow-hidden bg-black">
            {videoId ? (
              <YouTubeLivePlayer
                className="absolute inset-0 size-full"
                onStatusChange={(state) => {
                  setPlayback(state);
                  onPlaybackStatusChange(state);
                }}
                title="YouTube Live video preview"
                videoId={videoId}
              />
            ) : (
              <div className="absolute inset-0 grid place-items-center px-6 text-center">
                <div>
                  <p className="font-heading text-base font-semibold">Live stream preview</p>
                  <p className="mt-2 text-sm leading-6 text-white/65">
                    Your YouTube Live stream will appear here after you connect
                    its link.
                  </p>
                </div>
              </div>
            )}
          </div>
          <div className="studio-live-meta">
            <span className="text-xs font-medium text-white/75">
              YouTube · {getYouTubePlaybackLabel(playback.status)}
            </span>
            {canShowCustomerEngagement && <LiveAudiencePanel />}
          </div>
          <div className="studio-comments-panel">
            {canShowCustomerEngagement ? (
              <CustomerCommentsPanel
                comments={comments}
                customerName="Daavi's Live"
                identityLabel="Commenting as"
                onSendComment={addComment}
                onSendReaction={addReaction}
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
                className="m-3 rounded-control border border-white/15 bg-white/[0.05] px-4 py-3 text-sm leading-5 text-white/85"
                role="status"
              >
                {engagementStatusMessage}
              </p>
            )}
            </div>
        </section>

        {activePanel && (
          <>
            <button
              aria-label="Close Studio settings"
              className="fixed inset-0 z-20 bg-black/50"
              onClick={() => setActivePanel(null)}
              type="button"
            />
            <section
              aria-labelledby="studio-panel-heading"
              className="studio-controls-panel z-30 overflow-y-auto rounded-l-card border border-white/10 bg-[#202020] p-4 shadow-soft"
              id="studio-controls-panel"
              role="dialog"
            >
                <header className="mb-4 flex items-center justify-between gap-3">
                  <h2
                    className="font-heading text-sm font-semibold"
                    id="studio-panel-heading"
                  >
                    {activePanel === "playback"
                      ? "Customer playback"
                      : activePanel === "overlay"
                        ? "Text overlay"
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

                {activePanel === "playback" && (
                  <>
                    <div className="grid gap-2">
                      {viewerControls.map(({ icon: Icon, label }) => (
                        <Button
                          className="min-h-11 w-full justify-start"
                          disabled
                          key={label}
                          variant="secondary"
                        >
                          <Icon aria-hidden="true" size={16} />
                          {label}
                        </Button>
                      ))}
                    </div>
                    <p className="mt-4 text-xs leading-5 text-white/55">
                      Viewer controls activate when customer synchronization is
                      connected.
                    </p>
                  </>
                )}

                {activePanel === "overlay" && (
                  <SessionOverlaysWorkspace
                    sessionId={session?.sessionId ?? null}
                    sessionStatus={session?.status ?? "offline"}
                    overlays={operations.snapshot?.sessionOverlays ?? []}
                    onSave={async (overlay) => {
                      await runContentAction(() =>
                        operations.saveSessionOverlay(overlay),
                      );
                    }}
                    isBusy={operations.isLoading || isUpdatingSession || isSavingContent}
                    error={operations.error}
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
                      Disconnect the current shared YouTube stream. The next
                      connection must pass live verification before the room opens.
                    </p>
                    <Button
                      className="mt-4 w-full"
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
                        notes: claim.notes,
                      })
                    }
                  />
                )}
            </section>
          </>
        )}

        <nav
          aria-label="Studio tools"
          className="studio-tools-rail flex h-fit flex-col gap-2 rounded-card border border-white/10 bg-white/[0.06] p-1.5"
        >
            <button
              aria-controls="studio-controls-panel"
              aria-expanded={activePanel === "claims"}
              aria-label="W garment claims"
              className={`inline-flex size-11 items-center justify-center rounded-control transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                activePanel === "claims"
                  ? "bg-white text-charcoal"
                  : "text-white/70 hover:bg-white/10 hover:text-white"
              }`}
              onClick={() => togglePanel("claims")}
              title="W garment claims"
              type="button"
            >
              <Tag aria-hidden="true" size={19} />
            </button>
            <button
              aria-controls="studio-controls-panel"
              aria-expanded={activePanel === "playback"}
              aria-label="Customer playback controls"
              className={`inline-flex size-11 items-center justify-center rounded-control transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                activePanel === "playback"
                  ? "bg-white text-charcoal"
                  : "text-white/70 hover:bg-white/10 hover:text-white"
              }`}
              onClick={() => togglePanel("playback")}
              title="Customer playback controls"
              type="button"
            >
              <SlidersHorizontal aria-hidden="true" size={19} />
            </button>
            <button
              aria-controls="studio-controls-panel"
              aria-expanded={activePanel === "overlay"}
              aria-label="Text overlay"
              className={`inline-flex size-11 items-center justify-center rounded-control transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                activePanel === "overlay"
                  ? "bg-white text-charcoal"
                  : "text-white/70 hover:bg-white/10 hover:text-white"
              }`}
              onClick={() => togglePanel("overlay")}
              title="Text overlay"
              type="button"
            >
              <Type aria-hidden="true" size={19} />
            </button>
            <button
              aria-controls="studio-controls-panel"
              aria-expanded={activePanel === "announcements"}
              aria-label="Announcements and business information"
              className={`inline-flex size-11 items-center justify-center rounded-control transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                activePanel === "announcements"
                  ? "bg-white text-charcoal"
                  : "text-white/70 hover:bg-white/10 hover:text-white"
              }`}
              onClick={() => togglePanel("announcements")}
              title="Announcements and business information"
              type="button"
            >
              <Megaphone aria-hidden="true" size={19} />
            </button>
            <button
                aria-controls="studio-controls-panel"
                aria-expanded={activePanel === "stream"}
                aria-label="Change stream"
                className={`inline-flex size-11 items-center justify-center rounded-control transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                  activePanel === "stream"
                    ? "bg-white text-charcoal"
                    : "text-white/70 hover:bg-white/10 hover:text-white"
                }`}
                onClick={() => togglePanel("stream")}
                title="Change stream"
                type="button"
              >
                <Link2 aria-hidden="true" size={19} />
            </button>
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

