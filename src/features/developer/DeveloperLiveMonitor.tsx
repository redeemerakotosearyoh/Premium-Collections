import {
  Activity,
  Clock3,
  Layers,
  Megaphone,
  Pencil,
  Radio,
  ShieldAlert,
  SlidersHorizontal,
  Tag,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { CustomerCommentsPanel } from "../customer/components/CustomerCommentsPanel";
import { LiveShareButton } from "../customer/components/LiveShareButton";
import {
  type LiveComment,
  type LiveReaction,
  REACTION_OPTIONS,
} from "../customer/types";
import {
  useSharedLiveOperations,
  type SharedAnnouncement,
  type SharedLiveClaim,
} from "../live/useSharedLiveOperations";
import { SessionOverlaysWorkspace } from "../live/SessionOverlaysWorkspace";
import { LiveViewerModerationWorkspace } from "../live/LiveViewerModerationWorkspace";
import { useDashboardLivePresence } from "../live/useDashboardLivePresence";
import { LiveRoomInfoPanel } from "../live/LiveRoomInfoPanel";
import { useSharedLiveSession } from "../live/useSharedLiveSession";
import { useSharedYouTubeConnection } from "../live/useSharedYouTubeConnection";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";
import {
  canReportLivePlaybackReadiness,
  getSessionStartBlockedReason,
  isVerifiedLiveConnection,
  type LiveRoomConnection,
} from "../live/sharedYouTubeConnectionContext";
import {
  getYouTubePlaybackLabel,
  INITIAL_YOUTUBE_PLAYBACK,
  type YouTubePlaybackState,
} from "../live/youtubePlayback";
import { LiveBroadcastFrame } from "../live/LiveBroadcastFrame";
import { YouTubeLivePlayer } from "../live/YouTubeLivePlayer";
import { getDeveloperSessionToken } from "./devAdminAuth";
import {
  LivePowerControl,
  LiveYouTubeConnectControl,
  type LiveSessionAction,
} from "../live/LiveRoomToolbarActions";
import { reportYouTubePlayerReadiness } from "../live/youtubePlayerReadiness";
import { LiveControlDrawer } from "../live/LiveControlDrawer";
import {
  announceLiveControlPanel,
  useCloseWhenAnotherLiveControlPanelOpens,
} from "../live/LiveControlPanelCoordination";
import type { YouTubePlayer } from "../live/youtubeIframeApi";
import { StreamAppearancePanel } from "../live/StreamAppearancePanel";

type MonitorWorkspace =
  | "studio"
  | "controls"
  | "comments"
  | "moderation"
  | "claims"
  | "announcements"
  | "overlays"
  | "activity"
  | "history"
  | "appearance";

const monitorNavigation: {
  id: MonitorWorkspace;
  label: string;
  icon: LucideIcon;
}[] = [
  { id: "studio", label: "Live room and comments", icon: Radio },
  { id: "controls", label: "Connection and session controls", icon: SlidersHorizontal },
  { id: "comments", label: "Comments", icon: Activity },
  { id: "moderation", label: "Viewer moderation", icon: ShieldAlert },
  { id: "appearance", label: "Stream Appearance", icon: SlidersHorizontal },
  { id: "claims", label: "W claims", icon: Tag },
  { id: "announcements", label: "Announcements and business info", icon: Megaphone },
  { id: "overlays", label: "Pinned live text", icon: Layers },
  { id: "activity", label: "Customer activity", icon: Activity },
  { id: "history", label: "Session history", icon: Clock3 },
];

function getConnectionStatusMessage(status?: LiveRoomConnection["status"]) {
  switch (status) {
    case "live":
      return "YouTube verified live ·";
    case "upcoming":
      return "Scheduled YouTube broadcast waiting to start ·";
    case "not_live":
      return "YouTube confirms this video is not live ·";
    case "ended":
      return "YouTube broadcast has ended ·";
    case "unavailable":
      return "YouTube video or verification unavailable ·";
    case "reconnecting":
      return "Shared YouTube connection reconnecting ·";
    case "unverified":
    default:
      return "YouTube status unverified ·";
  }
}

export function DeveloperLiveMonitor({
  onNavigate,
  controlsWorkspace,
  initialWorkspace = "studio",
  showNavigation = true,
  workspaces,
  onWorkspaceChange,
  activeToolPanel: activeToolPanelProp,
  onToolPanelChange,
}: {
  onNavigate: (path: string) => void;
  controlsWorkspace?: ReactNode;
  initialWorkspace?: MonitorWorkspace;
  showNavigation?: boolean;
  workspaces?: MonitorWorkspace[];
  onWorkspaceChange?: (workspace: MonitorWorkspace) => void;
  activeToolPanel?: "overlays" | "moderation" | null;
  onToolPanelChange?: (panel: "overlays" | "moderation" | null) => void;
}) {
  const [workspace, setWorkspace] =
    useState<MonitorWorkspace>(initialWorkspace);
  const [localToolPanel, setLocalToolPanel] =
    useState<"overlays" | "moderation" | null>(null);
  const activeToolPanel =
    activeToolPanelProp === undefined ? localToolPanel : activeToolPanelProp;
  const panelGroupId = useId();
  const activePanelId = activeToolPanel
    ? `${panelGroupId}-${activeToolPanel}`
    : `${panelGroupId}-closed`;
  useCloseWhenAnotherLiveControlPanelOpens(
    activePanelId,
    activeToolPanel !== null,
    () => {
      if (onToolPanelChange) {
        onToolPanelChange(null);
      } else {
        setLocalToolPanel(null);
      }
    },
  );
  const token = getDeveloperSessionToken();
  const operations = useSharedLiveOperations({ token });
  const session = useSharedLiveSession();
  const dashboardPresenceError = useDashboardLivePresence({
    sessionId: session.session?.sessionId ?? null,
    token,
    enabled: session.session?.status === "live",
  });
  const connection = useSharedYouTubeConnection();
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const videoId = connection.connection?.videoId ?? null;
  const [playbackEntry, setPlaybackEntry] = useState<{
    videoId: string | null;
    state: YouTubePlaybackState;
  }>({ videoId, state: INITIAL_YOUTUBE_PLAYBACK });
  const playback =
    playbackEntry.videoId === videoId
      ? playbackEntry.state
      : INITIAL_YOUTUBE_PLAYBACK;
  const endedVideoId = useRef<string | null>(null);
  const visibleNavigation = workspaces
    ? monitorNavigation.filter(({ id }) => workspaces.includes(id))
    : monitorNavigation;
  function changeWorkspace(nextWorkspace: MonitorWorkspace) {
    setWorkspace(nextWorkspace);
    onWorkspaceChange?.(nextWorkspace);
  }

  function toggleToolPanel(panel: "overlays" | "moderation" | null) {
    const nextPanel = activeToolPanel === panel ? null : panel;
    if (workspace !== "studio") {
      changeWorkspace("studio");
    }
    if (nextPanel) {
      announceLiveControlPanel(`${panelGroupId}-${nextPanel}`);
    }
    if (onToolPanelChange) {
      onToolPanelChange(nextPanel);
    } else {
      setLocalToolPanel(nextPanel);
    }
  }

  async function runAction(action: string, operation: () => Promise<unknown>) {
    setActionError(null);
    setActionMessage(null);
    setBusyAction(action);
    try {
      await operation();
      setActionMessage("The shared live-room data has been updated.");
    } catch (error) {
      setActionError(
        normalizeUserFacingError(error, "The action could not be completed."),
      );
      throw error;
    } finally {
      setBusyAction(null);
    }
  }

  async function disconnectSharedStream() {
    if (session.isLoading || session.error || !session.session) {
      throw new Error(
        "Check the Premium Collections session status before disconnecting this stream.",
      );
    }
    if (session.session.status === "live") {
      throw new Error(
        "End the Premium Collections app session before disconnecting its YouTube stream.",
      );
    }

    await runAction("connection", async () => {
      await connection.disconnect(token);
      setActionMessage("The shared YouTube stream was disconnected.");
    });
  }

  function handlePlaybackStatusChange(
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    connectionGeneration?: number,
    readinessEpoch?: number,
  ) {
    setPlaybackEntry({ videoId, state });
    void reportYouTubePlayerReadiness(
      token,
      videoId,
      connectionGeneration ?? 1,
      readinessEpoch ?? 1,
      state,
      playerInstanceId,
      sequence,
    ).catch((error: unknown) =>
      setActionError(
        normalizeUserFacingError(
          error,
          "The YouTube playback status could not be shared.",
        ),
      ),
    );
    if (state.status === "ended" && videoId && endedVideoId.current !== videoId) {
      endedVideoId.current = videoId;
      void connection.markEnded(token).catch((error: unknown) =>
        setActionError(
          normalizeUserFacingError(
            error,
            "The ended broadcast status could not be shared.",
          ),
        ),
      );
    }
  }

  function handleSessionAction(action: LiveSessionAction) {
    return runAction("session", async () => {
      if (action === "start") {
        await session.startSession(token);
      } else {
        await session.endSession(token, session.session?.sessionId ?? null);
      }
    }).then(() => undefined);
  }

  return (
    <div
      className={
        showNavigation
          ? workspace === "studio"
            ? "developer-live-monitor-layout developer-live-monitor-layout--studio"
            : "developer-live-monitor-layout"
          : "grid gap-4"
      }
    >
      <div className="grid min-w-0 content-start gap-4">
        {actionError && (
          <p className="rounded-control bg-error-surface px-3 py-2 text-sm text-error" role="alert">
            {actionError}
          </p>
        )}
        {dashboardPresenceError && (
          <p
            className="rounded-control bg-amber-950/90 px-3 py-2 text-sm text-amber-100"
            role="alert"
          >
            {dashboardPresenceError}
          </p>
        )}
        {actionMessage && (
          <p className="rounded-control bg-success-surface px-3 py-2 text-sm text-success" role="status">
            {actionMessage}
          </p>
        )}

        {workspace === "studio" && (
          <DeveloperLiveStudioWorkspace
            connection={connection.connection}
            connectionError={connection.error}
            canDisconnectStream={Boolean(
              connection.connection &&
                session.session &&
                !session.isLoading &&
                !session.error &&
                session.session.status !== "live" &&
                busyAction === null,
            )}
            isBusy={busyAction !== null}
            isConnectionLoading={connection.isLoading}
            onDisconnectStream={disconnectSharedStream}
            onNavigate={onNavigate}
            onSendComment={(message) =>
              runAction("send-comment", () => operations.sendMessage(message)).then(
                () => undefined,
              )
            }
            onSendLike={() => operations.sendLike().then(() => undefined)}
            operations={operations}
            playback={playback}
            session={session.session}
            sessionError={session.error}
            sessionLoading={session.isLoading}
            onSessionAction={(action) =>
              handleSessionAction(action).catch(() => undefined)
            }
            onPlaybackStatusChange={handlePlaybackStatusChange}
            activeToolPanel={activeToolPanel}
            onOpenPinnedText={() => toggleToolPanel("overlays")}
            onOpenModeration={() => toggleToolPanel("moderation")}
            onCloseToolPanel={() => toggleToolPanel(null)}
            onSavePinnedText={(message, position, textSize) =>
              runAction("pinned-text", () =>
                operations.setPinnedText(message, position, textSize),
              )
            }
            onSetModeration={(customerId, customerName, action, enabled, muteDurationMinutes) =>
              runAction("customer-moderation", () =>
                operations.setCustomerModeration(
                  customerId,
                  customerName,
                  action,
                  enabled,
                  muteDurationMinutes,
                ),
              )
            }
          />
        )}
        {workspace === "controls" && (
          controlsWorkspace ?? <LiveControlsWorkspace
            connection={connection.connection}
            connectionError={connection.error}
            isConnectionLoading={connection.isLoading}
            onDisconnect={disconnectSharedStream}
            onNavigate={onNavigate}
            onSessionAction={(action) =>
              handleSessionAction(action).catch(() => undefined)
            }
            onPlaybackStatusChange={handlePlaybackStatusChange}
            isBusy={busyAction !== null}
            session={session.session}
            sessionError={session.error}
            sessionLoading={session.isLoading}
          />
        )}
        {workspace === "comments" && (
          <CommentsWorkspace
            messages={operations.snapshot?.messages ?? []}
            reactions={operations.snapshot?.reactions ?? []}
            onSend={(message) =>
              runAction("send-comment", () => operations.sendMessage(message))
            }
            hasOlderMessages={operations.hasOlderMessages}
            isLoadingOlderMessages={operations.isLoadingOlderMessages}
            olderMessagesError={operations.olderMessagesError}
            onLoadOlderMessages={operations.loadOlderMessages}
            isBusy={busyAction !== null}
            error={operations.error}
          />
        )}
        {workspace === "moderation" && (
          <LiveViewerModerationWorkspace
            viewers={operations.snapshot?.viewers ?? []}
            viewerCount={operations.snapshot?.viewerCount ?? null}
            moderation={operations.snapshot?.customerModeration ?? []}
            isBusy={busyAction !== null || operations.isLoading}
            error={operations.error}
            onSetModeration={async (customerId, customerName, action, enabled, muteDurationMinutes) => {
              await runAction("viewer-moderation", () =>
                operations.setCustomerModeration(
                  customerId,
                  customerName,
                  action,
                  enabled,
                  muteDurationMinutes,
                ),
              );
            }}
          />
        )}
        {workspace === "appearance" && (
          <div className="rounded-card border border-white/10 bg-charcoal p-5 text-white">
            <StreamAppearancePanel
              appearance={
                session.session?.appearance ?? {
                  saturation: 100,
                  clarity: 100,
                  updatedAt: null,
                  updatedBy: null,
                }
              }
              editable={false}
              onPreviewChange={() => undefined}
            />
          </div>
        )}
        {workspace === "claims" && (
        <ClaimsWorkspace
          claims={operations.snapshot?.claims ?? []}
          claimStatusHistoryAvailable={
            operations.snapshot?.claimStatusHistoryAvailable ?? true
          }
          onSave={(claim) =>
            runAction("save-claim", () =>
              operations.updateClaim(claim.id, {
                status: claim.status,
                garmentLabel: claim.garmentLabel,
                size: claim.size,
                colour: claim.colour,
                notes: claim.notes,
              }),
            )
          }
          isBusy={busyAction !== null}
          error={operations.error}
        />
        )}
        {workspace === "announcements" && (
        operations.snapshot ? (
          <AnnouncementsWorkspace
            key={operations.snapshot.businessSettings.updatedAt ?? "unset"}
            announcements={operations.snapshot.announcements}
            businessSettings={operations.snapshot.businessSettings}
            onSaveAnnouncement={(announcement) =>
              runAction("save-announcement", () =>
                operations.saveAnnouncement(announcement),
              )
            }
            onDeleteAnnouncement={(id) =>
              runAction("delete-announcement", () =>
                operations.deleteAnnouncement(id),
              ).catch(() => undefined)
            }
            onSaveBusinessSettings={(settings) =>
              runAction("save-settings", () =>
                operations.saveBusinessSettings(settings),
              )
            }
            isBusy={busyAction !== null}
            error={operations.error}
          />
        ) : (
          <Card>
            <p className="text-sm text-secondary">
              {operations.error ?? "Loading shared announcements and business information…"}
            </p>
          </Card>
        )
        )}
        {workspace === "overlays" && (
        <SessionOverlaysWorkspace
          sessionId={session.session?.sessionId ?? null}
          sessionStatus={session.session?.status ?? "offline"}
          overlays={operations.snapshot?.sessionOverlays ?? []}
          businessSettings={operations.snapshot?.businessSettings ?? null}
          onSave={(message, position, textSize) =>
            runAction("save-pinned-text", () =>
              operations.setPinnedText(message, position, textSize),
            )
          }
          isBusy={busyAction !== null}
          error={operations.error}
        />
        )}
        {workspace === "activity" && (
        <CustomerActivityWorkspace
          claims={operations.snapshot?.claims ?? []}
          messages={operations.snapshot?.messages ?? []}
          reactions={operations.snapshot?.reactions ?? []}
          isLoading={operations.isLoading}
          error={operations.error}
          sessionId={session.session?.sessionId ?? null}
          sessionStatus={session.session?.status ?? "offline"}
          sessionError={session.error}
        />
        )}
        {workspace === "history" && (
        <HistoryWorkspace
          history={operations.snapshot?.sessionHistory ?? []}
          auditLogs={operations.snapshot?.auditLogs ?? []}
          isLoading={operations.isLoading}
          error={operations.error}
        />
        )}

        {operations.snapshot?.persistenceMode === "local-json" && (
          <p className="text-xs leading-5 text-warning">
            Live operations are using the local JSON fallback. Data is not shared
            between multiple backend instances and is not a permanent hosted database.
            Configure Supabase and apply the operational migration for production use.
          </p>
        )}
      </div>

      {showNavigation && workspace !== "studio" && (
        <nav
          aria-label="Live Operations tools"
          className="developer-live-tool-rail h-fit"
        >
          {visibleNavigation.map(({ icon: Icon, id, label }) => {
            const isToolPanel = id === "overlays" || id === "moderation";
            const isActive = isToolPanel
              ? activeToolPanel === id
              : workspace === id;
            return (
              <button
                aria-current={isActive ? "page" : undefined}
                aria-expanded={isToolPanel ? isActive : undefined}
                aria-label={isActive ? `Close ${label.toLowerCase()}` : label}
                className={`inline-flex size-11 items-center justify-center rounded-control transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                  isActive
                    ? "bg-white/20 text-white"
                    : "text-white/75 hover:bg-white/10 hover:text-white"
                }`}
                key={id}
                onClick={() =>
                  isToolPanel
                    ? toggleToolPanel(id)
                    : changeWorkspace(id)
                }
                title={isActive ? `Close ${label.toLowerCase()}` : label}
                type="button"
              >
                {isActive ? (
                  <X aria-hidden="true" size={18} />
                ) : (
                  <Icon aria-hidden="true" size={18} />
                )}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}

function DeveloperLiveStudioWorkspace({
  connection,
  connectionError,
  canDisconnectStream,
  isBusy,
  isConnectionLoading,
  onDisconnectStream,
  onNavigate,
  activeToolPanel,
  onOpenPinnedText,
  onOpenModeration,
  onCloseToolPanel,
  onSavePinnedText,
  onSetModeration,
  onSendComment,
  onSendLike,
  onSessionAction,
  operations,
  playback,
  session,
  sessionError,
  sessionLoading,
  onPlaybackStatusChange,
}: {
  connection: ReturnType<typeof useSharedYouTubeConnection>["connection"];
  connectionError: string | null;
  canDisconnectStream: boolean;
  isBusy: boolean;
  isConnectionLoading: boolean;
  onDisconnectStream: () => Promise<void>;
  onNavigate: (path: string) => void;
  activeToolPanel: "overlays" | "moderation" | null;
  onOpenPinnedText: () => void;
  onOpenModeration: () => void;
  onCloseToolPanel: () => void;
  onSavePinnedText: (
    message: string | null,
    position:
      | "top-left"
      | "top-center"
      | "top-right"
      | "center-left"
      | "center"
      | "center-right"
      | "bottom-left"
      | "bottom-center"
      | "bottom-right",
    textSize: number,
  ) => Promise<void>;
  onSetModeration: (
    customerId: string,
    customerName: string,
    action: "mute" | "block",
    enabled: boolean,
    muteDurationMinutes: number | null,
  ) => Promise<void>;
  onSendComment: (message: string) => Promise<void>;
  onSendLike: () => Promise<void>;
  onSessionAction: (action: LiveSessionAction) => Promise<void>;
  operations: ReturnType<typeof useSharedLiveOperations>;
  playback: YouTubePlaybackState;
  session: ReturnType<typeof useSharedLiveSession>["session"];
  sessionError: string | null;
  sessionLoading: boolean;
  onPlaybackStatusChange: (
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    connectionGeneration?: number,
    readinessEpoch?: number,
  ) => void;
}) {
  const toolsPanelId = useId();
  const [tapLikeError, setTapLikeError] = useState<string | null>(null);
  const [tapHearts, setTapHearts] = useState<
    Array<{ id: number; x: number; y: number; style: CSSProperties }>
  >([]);
  const nextTapHeartId = useRef(0);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [playerMuted, setPlayerMuted] = useState(false);
  const videoId = connection?.videoId ?? null;
  const comments: LiveComment[] = (operations.snapshot?.messages ?? [])
    .filter((message) => message.removedAt === null)
    .map((message) => ({
      id: message.id,
      tiktokName: message.authorName,
      message: message.message,
      createdAt: Date.parse(message.createdAt),
      isOwn: message.actorRole === "developer",
    }));
  const reactions: LiveReaction[] = (
    operations.snapshot?.reactions ?? []
  ).flatMap((reaction) => {
    const option = REACTION_OPTIONS.find(
      ({ emoji }) => emoji === reaction.emoji,
    );
    return option
      ? [
          {
            id: reaction.id,
            tiktokName: reaction.authorName,
            emoji: option.emoji,
            createdAt: Date.parse(reaction.createdAt),
            isOwn: reaction.actorRole === "developer",
          },
        ]
      : [];
  });
  const likeCount = operations.likeCount;
  const isSessionLive = Boolean(
    session?.status === "live" && !sessionLoading && !sessionError,
  );
  const canEngage = isSessionLive;
  const interactionDisabledMessage = sessionLoading
    ? "Checking the shared Premium Collections app session."
    : sessionError || !session
      ? "The shared Premium Collections app-session status is unavailable."
      : session.status !== "live"
        ? "Comments will open when the live room starts."
          : `${playback.message} Customer comments remain available while the live room is active.`;
  const studioStatusMessage = isConnectionLoading
    ? "Checking the shared YouTube connection."
    : connectionError
      ? "The shared YouTube status could not be verified."
      : videoId
        ? `${getConnectionStatusMessage(connection?.status)} ${getYouTubePlaybackLabel(playback.status)} · ${playback.message}`
      : "Use the YouTube button on the live toolbar to connect a video.";
  const pinnedOverlays = [
    ...(isSessionLive
      ? (operations.snapshot?.sessionOverlays ?? [])
        .filter((overlay) => overlay.isActive && overlay.isPinned)
        .map((overlay) => ({
          id: `session-${overlay.id}`,
          message: overlay.message,
          position: overlay.position,
          textSize: overlay.textSize,
        }))
      : []),
  ];
  const handleRoomTap = async (event: MouseEvent<HTMLElement>) => {
    const target = event.target;
    if (
      !(target instanceof Element) ||
      !target.closest(".developer-live-studio__video") ||
      target.closest(
        "button, a, input, textarea, select, form, [role='button'], [contenteditable='true']",
      ) ||
      !canEngage ||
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
      await onSendLike();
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

  return (
    <section
      aria-label="Developer live room, comments, and controls in a portrait 9 by 16 workspace"
      className="developer-live-studio"
      onClick={(event) => void handleRoomTap(event)}
    >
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
      <header className="developer-live-studio__topbar">
        <button
          aria-label="Exit live interface"
          className="live-room-icon-button inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/45 text-white/90 backdrop-blur-md transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          onClick={() => onNavigate("/developer/dashboard/overview")}
          title="Exit the live interface. The shopping session remains open until ended in Power controls."
          type="button"
        >
          <X aria-hidden="true" size={20} />
        </button>
      </header>
      <header
        aria-label="Developer live management toolbar"
        className="developer-live-studio__header live-management-toolbar"
      >
        <LiveYouTubeConnectControl
          canDisconnect={canDisconnectStream}
          onDisconnect={onDisconnectStream}
          token={getDeveloperSessionToken()}
        />
        <Button
          aria-controls={toolsPanelId}
          aria-expanded={activeToolPanel === "overlays"}
          aria-label={
            activeToolPanel === "overlays"
              ? "Close pinned text settings"
              : "Pin text on live room"
          }
          className={`live-management-toolbar__button ${
            activeToolPanel === "overlays" ? "is-active" : ""
          } ${isSessionLive ? "is-ready" : ""}`}
          data-label="Pin Text"
          onClick={onOpenPinnedText}
          title="Pin text on live room"
          variant="secondary"
        >
          {activeToolPanel === "overlays" ? (
            <X aria-hidden="true" size={18} />
          ) : (
            <Pencil aria-hidden="true" size={18} />
          )}
        </Button>
        <Button
          aria-controls={toolsPanelId}
          aria-expanded={activeToolPanel === "moderation"}
          aria-label={
            activeToolPanel === "moderation"
              ? "Close viewer moderation"
              : "Viewer moderation"
          }
          className={`live-management-toolbar__button ${
            activeToolPanel === "moderation" ? "is-active" : ""
          } ${isSessionLive ? "is-ready" : ""}`}
          data-label="Viewer Moderation"
          onClick={onOpenModeration}
          title="Viewer moderation"
          variant="secondary"
        >
          {activeToolPanel === "moderation" ? (
            <X aria-hidden="true" size={18} />
          ) : (
            <ShieldAlert aria-hidden="true" size={18} />
          )}
        </Button>
        <LivePowerControl
          canStartSession={isVerifiedLiveConnection(connection, session)}
          isBusy={isBusy}
          onSessionAction={onSessionAction}
          onTogglePlayerMute={handleTogglePlayerMute}
          previewPlaying={playback.status === "playing"}
          playerMuted={playerMuted}
          playerReady={playerReady}
          sessionPlaybackReady={session?.playbackReady === true}
          sessionPlaybackStatus={session?.playbackStatus ?? "unknown"}
          sessionError={sessionError}
          sessionLoading={sessionLoading}
          sessionStatus={session?.status ?? null}
        />
      </header>
      <LiveBroadcastFrame
        appearance={session?.appearance}
        className="developer-live-studio__video"
        connectionGeneration={connection?.connectionGeneration ?? 1}
        isLiveBroadcast={canReportLivePlaybackReadiness(connection, session)}
        maintainReadinessLease
        onPlayerReady={handlePlayerReady}
        onPlaybackStatusChange={onPlaybackStatusChange}
        placeholderMessage={
          isConnectionLoading
            ? "Loading the shared video connection…"
            : connectionError
              ? `Connection status unavailable: ${connectionError}`
              : "Live video will appear here when connected."
        }
        title="Developer YouTube Live preview"
        videoId={!isConnectionLoading && !connectionError ? videoId : null}
        readinessEpoch={session?.readinessEpoch ?? 1}
      />
      <LiveRoomInfoPanel
        announcements={operations.snapshot?.announcements ?? null}
        className="developer-live-studio__side"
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
          canEngage && !operations.isLoading
            ? () => onSendLike()
            : undefined
        }
        likeCount={likeCount}
        likeAggregationAvailable={
          operations.snapshot?.likeAggregationAvailable ?? true
        }
        roseCount={operations.snapshot?.roseCount ?? null}
        viewerCount={operations.snapshot?.viewerCount ?? null}
        viewers={operations.snapshot?.viewers ?? []}
        activitySnapshot={operations.snapshot}
        overlays={pinnedOverlays}
        playbackLabel={
          videoId
            ? getYouTubePlaybackLabel(playback.status)
            : "NOT CONNECTED"
        }
        statusMessage={studioStatusMessage}
      >
        <div className="developer-live-studio__comments">
          {operations.error && (
            <p className="mb-2 text-sm text-red-100" role="alert">
              {operations.error}
            </p>
          )}
          <CustomerCommentsPanel
            comments={comments}
            customerName="Developer"
            identityLabel="Commenting as"
            roseCount={operations.snapshot?.roseCount ?? null}
            shareControl={
              <LiveShareButton
                sessionId={session?.status === "live" ? session.sessionId : null}
                videoId={videoId}
              />
            }
            isBusy={isBusy || operations.isLoading}
            interactionDisabledMessage={
              canEngage ? null : interactionDisabledMessage
            }
            interactionHint="Engage with viewers using comments and reactions."
            onSendComment={async (message) => {
              await onSendComment(message);
              return true;
            }}
            reactions={reactions}
            hasOlderComments={operations.hasOlderMessages}
            isLoadingOlderComments={operations.isLoadingOlderMessages}
            olderCommentsError={operations.olderMessagesError}
            onLoadOlderComments={() => operations.loadOlderMessages()}
            previewLabel={
              operations.error
                ? "Sync unavailable"
                : operations.snapshot?.persistenceMode === "supabase"
                  ? "Shared"
                  : "Local backend"
            }
          />
        </div>
      </LiveRoomInfoPanel>
      {activeToolPanel && (
        <LiveControlDrawer
          id={toolsPanelId}
          isOpen
          onClose={onCloseToolPanel}
          title={
            activeToolPanel === "overlays"
              ? "Pinned live text"
              : "Viewer moderation"
          }
        >
          {activeToolPanel === "overlays" ? (
            <SessionOverlaysWorkspace
              sessionId={session?.sessionId ?? null}
              sessionStatus={session?.status ?? "offline"}
              overlays={operations.snapshot?.sessionOverlays ?? []}
              businessSettings={operations.snapshot?.businessSettings ?? null}
              onSave={onSavePinnedText}
              isBusy={operations.isLoading || isBusy}
              error={operations.error}
              dark
            />
          ) : (
            <LiveViewerModerationWorkspace
              viewers={operations.snapshot?.viewers ?? []}
              viewerCount={operations.snapshot?.viewerCount ?? null}
              moderation={operations.snapshot?.customerModeration ?? []}
              isBusy={operations.isLoading || isBusy}
              error={operations.error}
              onSetModeration={onSetModeration}
              dark
            />
          )}
        </LiveControlDrawer>
      )}
    </section>
  );
}

function LiveControlsWorkspace({
  connection,
  connectionError,
  isConnectionLoading,
  onDisconnect,
  onNavigate,
  onSessionAction,
  onPlaybackStatusChange,
  isBusy,
  session,
  sessionError,
  sessionLoading,
}: {
  connection: ReturnType<typeof useSharedYouTubeConnection>["connection"];
  connectionError: string | null;
  isConnectionLoading: boolean;
  onDisconnect: () => Promise<void>;
  onNavigate: (path: string) => void;
  onSessionAction: (action: LiveSessionAction) => Promise<void>;
  onPlaybackStatusChange: (
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    connectionGeneration?: number,
    readinessEpoch?: number,
  ) => void;
  isBusy: boolean;
  session: ReturnType<typeof useSharedLiveSession>["session"];
  sessionError: string | null;
  sessionLoading: boolean;
}) {
  const [playbackEntry, setPlaybackEntry] = useState(() => ({
    videoId: connection?.videoId ?? null,
    state: INITIAL_YOUTUBE_PLAYBACK,
  }));
  const playerRef = useRef<YouTubePlayer | null>(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [playerMuted, setPlayerMuted] = useState(false);
  const playback =
    playbackEntry.videoId === connection?.videoId
      ? playbackEntry.state
      : INITIAL_YOUTUBE_PLAYBACK;
  const hasSavedConnection = Boolean(
    !isConnectionLoading &&
      !connectionError &&
      connection,
  );
  const sessionStartBlockedReason =
    isConnectionLoading || connectionError
      ? null
      : getSessionStartBlockedReason(connection);
  const canStartSession =
    hasSavedConnection && sessionStartBlockedReason === null;
  const isSessionVerified = Boolean(
    session && !sessionLoading && !sessionError,
  );
  const isSessionLive = isSessionVerified && session?.status === "live";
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

  return (
    <>
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-heading text-base font-semibold">Shared YouTube connection</h2>
            <p className="mt-1 text-sm leading-6 text-secondary">
              This connection is shared with the Business Owner dashboard and customer room.
            </p>
          </div>
          <Badge variant={connectionError ? "error" : "neutral"}>
            {connectionError
              ? "Unavailable"
              : connection
                ? connection.status === "live"
                  ? "YouTube verified live"
                  : connection.status === "not_live"
                    ? "YouTube not live"
                    : connection.status === "upcoming"
                      ? "Scheduled · waiting to start"
                    : connection.status === "ended"
                      ? "URL saved · ended"
                      : connection.status === "unavailable"
                        ? "YouTube unavailable"
                        : "URL saved · unverified"
                : "Not connected"}
          </Badge>
        </div>
        <p className="mt-4 text-sm leading-5 text-secondary">
          The saved video link is shared with the Owner and customer room.
          When configured, the server checks live status with the official YouTube
          Data API. If verification is unavailable, the connection remains
          unverified.
        </p>
        {connection && (
          <Button
            className="mt-4"
            disabled={!isSessionVerified || isSessionLive}
            onClick={() => void onDisconnect()}
            variant="secondary"
          >
            Disconnect stream
          </Button>
        )}
        {isSessionLive && (
          <p className="mt-2 text-xs leading-5 text-secondary">
            End the Premium Collections shopping session before disconnecting this stream.
          </p>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(16rem,0.7fr)]">
        <Card className="p-0">
          <div className="border-b border-border px-4 py-3">
            <h2 className="font-heading text-sm font-semibold">Live video preview</h2>
          </div>
          <div className="relative aspect-video overflow-hidden bg-charcoal">
            {hasSavedConnection && connection ? (
              <YouTubeLivePlayer
                appearance={session?.appearance}
                className="absolute inset-0 size-full"
                connectionGeneration={connection.connectionGeneration ?? 1}
                isLiveBroadcast={canReportLivePlaybackReadiness(
                  connection,
                  session,
                )}
                maintainReadinessLease
                onPlayerReady={handlePlayerReady}
                onStatusChange={(
                  state,
                  playerInstanceId,
                  sequence,
                  reportedConnectionGeneration,
                  readinessEpoch,
                ) => {
                  setPlaybackEntry({
                    videoId: connection?.videoId ?? null,
                    state,
                  });
                  onPlaybackStatusChange(
                    state,
                    playerInstanceId,
                    sequence,
                    reportedConnectionGeneration,
                    readinessEpoch,
                  );
                }}
                readinessEpoch={session?.readinessEpoch ?? 1}
                title="Shared YouTube Live preview"
                videoId={connection.videoId}
              />
            ) : (
              <div className="grid size-full place-items-center text-sm text-white/70">
                {isConnectionLoading
                  ? "Checking connection…"
                  : connectionError
                    ? "Shared connection status unavailable."
                    : "No video connected."}
              </div>
            )}
          </div>
          <p className="px-4 py-3 text-xs leading-5 text-muted" role="status">
            {isConnectionLoading
              ? "Checking the shared YouTube connection."
              : connectionError
                ? `Connection status unavailable: ${connectionError}`
                : connection
                  ? `${getYouTubePlaybackLabel(playback.status)} · ${playback.message}`
                  : "No shared YouTube video is connected. Broadcast status is unverified."}
          </p>
        </Card>
        <Card>
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-heading text-sm font-semibold">Premium Collections session</h2>
            <Badge variant={sessionError ? "error" : isSessionLive ? "success" : "neutral"}>
              {sessionLoading
                ? "Checking"
                : !isSessionVerified
                  ? "Unavailable"
                  : isSessionLive
                    ? "APP SESSION ACTIVE"
                    : "OFFLINE"}
            </Badge>
          </div>
          {sessionError && <p className="mt-3 text-sm text-error">{sessionError}</p>}
          {isSessionVerified && session?.updatedBy && (
            <p className="mt-3 text-xs text-muted">
              Last updated by {session.updatedBy.replace("-", " ")} · {formatDate(session.updatedAt)}
            </p>
          )}
          <div className="mt-4">
            <LivePowerControl
              canStartSession={canStartSession}
              isBusy={isBusy}
              onSessionAction={onSessionAction}
              onTogglePlayerMute={handleTogglePlayerMute}
              previewPlaying={playback.status === "playing"}
              playerMuted={playerMuted}
              playerReady={playerReady}
              sessionPlaybackReady={session?.playbackReady === true}
              sessionPlaybackStatus={session?.playbackStatus ?? "unknown"}
              sessionError={sessionError}
              sessionLoading={sessionLoading}
              sessionStatus={session?.status ?? null}
            />
          </div>
          <p className="mt-3 text-xs leading-5 text-muted">
            Ending this Premium Collections session does not stop the YouTube broadcast.
          </p>
        </Card>
      </div>

      <Card>
        <h2 className="font-heading text-sm font-semibold">Shared live-room controls</h2>
        <p className="mt-2 text-sm leading-6 text-secondary">
          Starting or ending the Premium Collections session is synchronized
          across the live room. Audio mute remains under each viewer&apos;s YouTube
          controls.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => onNavigate("/developer/dashboard/app-management")} variant="secondary">
            Open App Management
          </Button>
          <Button
            onClick={() =>
              onNavigate(
                connection
                  ? `/live/${connection.videoId}`
                  : "/",
              )
            }
            variant="secondary"
          >
            Customer live room
          </Button>
        </div>
      </Card>
    </>
  );
}

function CommentsWorkspace({
  messages,
  reactions,
  onSend,
  hasOlderMessages,
  isLoadingOlderMessages,
  olderMessagesError,
  onLoadOlderMessages,
  isBusy,
  error,
}: {
  messages: NonNullable<ReturnType<typeof useSharedLiveOperations>["snapshot"]>["messages"];
  reactions: NonNullable<ReturnType<typeof useSharedLiveOperations>["snapshot"]>["reactions"];
  onSend: (message: string) => Promise<void>;
  hasOlderMessages: boolean;
  isLoadingOlderMessages: boolean;
  olderMessagesError: string | null;
  onLoadOlderMessages: () => Promise<void>;
  isBusy: boolean;
  error: string | null;
}) {
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const commentsScrollRef = useRef<HTMLDivElement>(null);
  const previousCommentsScroll = useRef<{
    firstId: string | null;
    scrollHeight: number;
    scrollTop: number;
  }>({ firstId: null, scrollHeight: 0, scrollTop: 0 });

  useLayoutEffect(() => {
    const container = commentsScrollRef.current;
    if (!container) {
      return;
    }
    const firstId = messages[0]?.id ?? null;
    const previous = previousCommentsScroll.current;
    if (previous.firstId && firstId && previous.firstId !== firstId) {
      container.scrollTop =
        previous.scrollTop + container.scrollHeight - previous.scrollHeight;
    }
    previousCommentsScroll.current = {
      firstId,
      scrollHeight: container.scrollHeight,
      scrollTop: container.scrollTop,
    };
  }, [messages]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setIsSubmitting(true);
    try {
      await onSend(message);
      setMessage("");
    } catch (requestError) {
      setFormError(
        normalizeUserFacingError(requestError, "The comment could not be sent."),
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="grid gap-4">
      <Card>
        <h2 className="font-heading text-base font-semibold">Comments and moderation</h2>
        <p className="mt-1 text-sm leading-6 text-secondary">
          Comments are shared with customers. Developer comments retain the developer role in records.
        </p>
        {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
        <form className="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={submit}>
          <input
            aria-label="Send a comment to the live room"
            className="min-h-11 min-w-0 flex-1 rounded-control border border-border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
            dir="ltr"
            maxLength={280}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Write as Developer"
            style={{ textAlign: "left" }}
            value={message}
          />
          <Button disabled={!message.trim() || isSubmitting || isBusy} type="submit">
            {isSubmitting ? "Sending…" : "Send comment"}
          </Button>
        </form>
        {formError && <p className="mt-2 text-sm text-error" role="alert">{formError}</p>}
      </Card>
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted" role={olderMessagesError ? "alert" : "status"}>
            {isLoadingOlderMessages
              ? "Loading older comments…"
              : olderMessagesError ??
                (hasOlderMessages
                  ? "Scroll to the top or load more to see earlier comments."
                  : "You’re viewing the start of this comment history.")}
          </p>
          {(hasOlderMessages || olderMessagesError) && (
            <Button
              disabled={isLoadingOlderMessages}
              onClick={() => void onLoadOlderMessages()}
              variant="secondary"
            >
              {olderMessagesError
                ? "Retry"
                : isLoadingOlderMessages
                  ? "Loading…"
                  : "Load older comments"}
            </Button>
          )}
        </div>
        <div
          aria-label="All shared live comments"
          className="max-h-96 overflow-y-auto overscroll-contain"
          onScroll={(event) => {
            if (
              event.currentTarget.scrollTop < 24 &&
              hasOlderMessages &&
              !isLoadingOlderMessages &&
              !olderMessagesError
            ) {
              void onLoadOlderMessages();
            }
          }}
          ref={commentsScrollRef}
        >
          {messages.length === 0 ? (
            <p className="text-sm text-secondary">No comments are available for this session.</p>
          ) : (
            <ul className="grid gap-3">
              {messages.map((item) => (
              <li className="flex items-start justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0" key={item.id}>
                <div className="min-w-0">
                  <p className="break-all text-sm font-semibold">
                    {item.authorName} <span className="font-normal text-muted">· {item.actorRole.replace("-", " ")}</span>
                  </p>
                  <p className="mt-1 break-words text-sm text-secondary">{item.message}</p>
                  <time className="mt-1 block text-xs text-muted" dateTime={item.createdAt}>
                    {formatDate(item.createdAt)}
                  </time>
                </div>
                {item.removedAt && (
                  <Badge variant="neutral">Removed</Badge>
                )}
              </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
      <Card>
        <h2 className="font-heading text-base font-semibold">Emoji reactions</h2>
        {reactions.length === 0 ? (
          <p className="mt-3 text-sm text-secondary">No reactions have been recorded for this session.</p>
        ) : (
          <ul className="mt-3 flex flex-wrap gap-2">
            {reactions.slice(-40).reverse().map((reaction) => (
              <li className="rounded-control border border-border px-3 py-2 text-sm" key={reaction.id}>
                <span aria-hidden="true" className="mr-2">{reaction.emoji}</span>
                <span className="font-medium">{reaction.authorName}</span>
                <time className="ml-2 text-xs text-muted" dateTime={reaction.createdAt}>
                  {formatDate(reaction.createdAt)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function ClaimsWorkspace({
  claims,
  claimStatusHistoryAvailable,
  onSave,
  isBusy,
  error,
}: {
  claims: SharedLiveClaim[];
  claimStatusHistoryAvailable: boolean;
  onSave: (claim: SharedLiveClaim) => Promise<void>;
  isBusy: boolean;
  error: string | null;
}) {
  const [drafts, setDrafts] = useState<Record<string, SharedLiveClaim>>({});
  const [actionError, setActionError] = useState<string | null>(null);

  function updateDraft(claim: SharedLiveClaim, patch: Partial<SharedLiveClaim>) {
    setDrafts((current) => ({
      ...current,
      [claim.id]: { ...(current[claim.id] ?? claim), ...patch },
    }));
  }

  async function save(claim: SharedLiveClaim) {
    setActionError(null);
    try {
      await onSave(drafts[claim.id] ?? claim);
      setDrafts((current) => {
        const next = { ...current };
        delete next[claim.id];
        return next;
      });
    } catch (requestError) {
      setActionError(
        normalizeUserFacingError(requestError, "The claim could not be saved."),
      );
    }
  }

  return (
    <Card>
      <h2 className="font-heading text-base font-semibold">W garment claims</h2>
      <p className="mt-1 text-sm leading-6 text-secondary">
        Customers who send W during a live session appear here with their TikTok names.
      </p>
      {(error || actionError) && <p className="mt-3 text-sm text-error" role="alert">{actionError ?? error}</p>}
      {!claimStatusHistoryAvailable && (
        <p className="mt-3 text-sm text-muted" role="status">
          Claim status history is awaiting the database follow-up migration. Current claim status remains available.
        </p>
      )}
      {claims.length === 0 ? (
        <p className="mt-5 text-sm text-secondary">No claims have been recorded for this session.</p>
      ) : (
        <ul className="mt-5 grid gap-4">
          {claims.map((claim) => {
            const draft = drafts[claim.id] ?? claim;
            return (
              <li className="rounded-card border border-border p-4" key={claim.id}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{claim.tiktokName}</p>
                    <p className="mt-1 text-xs text-muted">{formatDate(claim.createdAt)}</p>
                    <p className="mt-1 text-xs text-muted" title={claim.sessionId}>
                      Live session {claim.sessionId.slice(0, 8)}
                    </p>
                    {claim.messageId === null && (
                      <p className="mt-1 text-xs text-muted">
                        Original comment expired; claim details are retained.
                      </p>
                    )}
                  </div>
                  <Badge variant={claim.status === "completed" ? "success" : "neutral"}>
                    {claim.status}
                  </Badge>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-xs font-medium">
                    Status
                    <select
                      className="min-h-10 rounded-control border border-border bg-white px-2 text-sm"
                      onChange={(event) =>
                        updateDraft(claim, {
                          status: event.target.value as SharedLiveClaim["status"],
                        })
                      }
                      value={draft.status}
                    >
                      {["new", "noted", "labelled", "completed", "cancelled"].map((status) => (
                        <option key={status} value={status}>{status}</option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs font-medium">
                    Garment label
                    <input
                      className="min-h-10 rounded-control border border-border px-2 text-sm"
                      maxLength={120}
                      onChange={(event) => updateDraft(claim, { garmentLabel: event.target.value })}
                      value={draft.garmentLabel}
                    />
                  </label>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-xs font-medium">
                    Size
                    <input
                      className="min-h-10 rounded-control border border-border px-2 text-sm"
                      maxLength={40}
                      onChange={(event) =>
                        updateDraft(claim, { size: event.target.value })
                      }
                      value={draft.size}
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-medium">
                    Colour
                    <input
                      className="min-h-10 rounded-control border border-border px-2 text-sm"
                      maxLength={60}
                      onChange={(event) =>
                        updateDraft(claim, { colour: event.target.value })
                      }
                      value={draft.colour}
                    />
                  </label>
                </div>
                <label className="mt-3 grid gap-1 text-xs font-medium">
                  Notes
                  <textarea
                    className="min-h-20 rounded-control border border-border px-2 py-2 text-sm"
                    maxLength={500}
                    onChange={(event) => updateDraft(claim, { notes: event.target.value })}
                    value={draft.notes}
                  />
                </label>
                <Button className="mt-3" disabled={isBusy} onClick={() => void save(claim)}>
                  Save claim
                </Button>
                {claim.statusHistory.length > 0 && (
                  <ol
                    aria-label={`Status history for ${claim.tiktokName}'s claim`}
                    className="mt-4 grid gap-1 border-t border-border pt-3 text-xs text-muted"
                  >
                    {claim.statusHistory.map((entry) => (
                      <li key={entry.id}>
                        {entry.fromStatus ?? "created"} → {entry.toStatus} ·{" "}
                        {entry.actorRole.replace("-", " ")} · {formatDate(entry.changedAt)}
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function AnnouncementsWorkspace({
  announcements,
  businessSettings,
  onSaveAnnouncement,
  onDeleteAnnouncement,
  onSaveBusinessSettings,
  isBusy,
  error,
}: {
  announcements: SharedAnnouncement[];
  businessSettings: NonNullable<ReturnType<typeof useSharedLiveOperations>["snapshot"]>["businessSettings"] | undefined;
  onSaveAnnouncement: (announcement: Partial<SharedAnnouncement> & Pick<SharedAnnouncement, "kind" | "title" | "message">) => Promise<void>;
  onDeleteAnnouncement: (id: string) => Promise<void>;
  onSaveBusinessSettings: (settings: {
    mobileMoneyNumber: string;
    mobileMoneyAccountName: string;
    whatsAppNumber: string;
    deliveryInformation: string;
    shoppingInstructions: string;
    paymentInstructions: string;
  }) => Promise<void>;
  isBusy: boolean;
  error: string | null;
}) {
  const [editing, setEditing] = useState<SharedAnnouncement | null>(null);
  const [kind, setKind] = useState<SharedAnnouncement["kind"]>("general");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [isPinned, setIsPinned] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [overlayEnabled, setOverlayEnabled] = useState(false);
  const [overlayPosition, setOverlayPosition] =
    useState<SharedAnnouncement["overlayPosition"]>("top-center");
  const [settings, setSettings] = useState({
    mobileMoneyNumber: businessSettings?.mobileMoneyNumber ?? "",
    mobileMoneyAccountName: businessSettings?.mobileMoneyAccountName ?? "",
    whatsAppNumber: businessSettings?.whatsAppNumber ?? "",
    deliveryInformation: businessSettings?.deliveryInformation ?? "",
    shoppingInstructions: businessSettings?.shoppingInstructions ?? "",
    paymentInstructions: businessSettings?.paymentInstructions ?? "",
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  function editAnnouncement(announcement: SharedAnnouncement) {
    setEditing(announcement);
    setKind(announcement.kind);
    setTitle(announcement.title);
    setMessage(announcement.message);
    setIsPinned(announcement.isPinned);
    setIsActive(announcement.isActive);
    setOverlayEnabled(announcement.overlayEnabled);
    setOverlayPosition(announcement.overlayPosition);
  }

  async function submitAnnouncement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setSavedNotice(null);
    try {
      await onSaveAnnouncement({
        id: editing?.id,
        kind,
        title,
        message,
        isActive,
        isPinned,
        overlayEnabled,
        overlayPosition,
      });
      setEditing(null);
      setTitle("");
      setMessage("");
      setIsPinned(false);
      setIsActive(true);
      setOverlayEnabled(false);
      setOverlayPosition("top-center");
      setSavedNotice("Announcement saved.");
    } catch (requestError) {
      setFormError(
        normalizeUserFacingError(requestError, "The announcement could not be saved."),
      );
    }
  }

  async function submitSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setSavedNotice(null);
    try {
      await onSaveBusinessSettings(settings);
      setSavedNotice("Business information saved.");
    } catch (requestError) {
      setFormError(
        normalizeUserFacingError(requestError, "Business information could not be saved."),
      );
    }
  }

  return (
    <div className="grid gap-4">
      <Card>
        <h2 className="font-heading text-base font-semibold">Pinned announcements</h2>
        <p className="mt-1 text-sm leading-6 text-secondary">
          Changes appear in the shared customer room. Each action records the authenticated developer role.
        </p>
        {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
        <form className="mt-4 grid gap-3" onSubmit={submitAnnouncement}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs font-medium">
              Type
              <select
                className="min-h-10 rounded-control border border-border bg-white px-2 text-sm"
                onChange={(event) => setKind(event.target.value as SharedAnnouncement["kind"])}
                value={kind}
              >
                <option value="general">General</option>
                <option value="mobile-money">Mobile Money</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="delivery">Delivery</option>
                <option value="shopping-instructions">Shopping instructions</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs font-medium">
              Title
              <input
                className="min-h-10 rounded-control border border-border px-2 text-sm"
                maxLength={100}
                onChange={(event) => setTitle(event.target.value)}
                required
                value={title}
              />
            </label>
          </div>
          <label className="grid gap-1 text-xs font-medium">
            Message
            <textarea
              className="min-h-20 rounded-control border border-border px-2 py-2 text-sm"
              maxLength={1000}
              onChange={(event) => setMessage(event.target.value)}
              required
              value={message}
            />
          </label>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="inline-flex items-center gap-2">
              <input checked={isPinned} onChange={(event) => setIsPinned(event.target.checked)} type="checkbox" />
              Pin announcement
            </label>
            <label className="inline-flex items-center gap-2">
              <input checked={isActive} onChange={(event) => setIsActive(event.target.checked)} type="checkbox" />
              Visible to customers
            </label>
            <label className="inline-flex items-center gap-2">
              <input checked={overlayEnabled} onChange={(event) => setOverlayEnabled(event.target.checked)} type="checkbox" />
              Enable video overlay
            </label>
          </div>
          {overlayEnabled && (
            <label className="grid max-w-xs gap-1 text-xs font-medium">
              Overlay position
              <select
                className="min-h-10 rounded-control border border-border bg-white px-2 text-sm"
                onChange={(event) =>
                  setOverlayPosition(event.target.value as SharedAnnouncement["overlayPosition"])
                }
                value={overlayPosition}
              >
                <option value="top-center">Top-centre</option>
                <option value="bottom-center">Bottom-centre</option>
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={isBusy} type="submit">{editing ? "Save changes" : "Create announcement"}</Button>
            {editing && (
              <Button
                onClick={() => {
                  setEditing(null);
                  setTitle("");
                  setMessage("");
                }}
                type="button"
                variant="secondary"
              >
                Cancel edit
              </Button>
            )}
          </div>
          {(formError || savedNotice) && (
            <p className={`text-sm ${formError ? "text-error" : "text-success"}`} role={formError ? "alert" : "status"}>
              {formError ?? savedNotice}
            </p>
          )}
        </form>
        <ul className="mt-5 grid gap-3">
          {announcements.map((announcement) => (
            <li className="flex flex-wrap items-start justify-between gap-3 border-t border-border pt-3" key={announcement.id}>
              <div className="min-w-0">
                <p className="font-medium">{announcement.title}</p>
                <p className="mt-1 text-sm leading-5 text-secondary">{announcement.message}</p>
                <p className="mt-1 text-xs text-muted">
                  {announcement.isPinned ? "Pinned" : "Not pinned"} · {announcement.isActive ? "Visible" : "Hidden"} · {announcement.overlayEnabled ? `Video overlay (${announcement.overlayPosition})` : "No video overlay"} · updated by {announcement.updatedBy.replace("-", " ")}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button disabled={isBusy} onClick={() => editAnnouncement(announcement)} variant="secondary">Edit</Button>
                <Button disabled={isBusy} onClick={() => void onDeleteAnnouncement(announcement.id)} variant="secondary">Delete</Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <h2 className="font-heading text-base font-semibold">Business payment and contact information</h2>
        <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={submitSettings}>
          <SettingsInput label="Mobile Money number" value={settings.mobileMoneyNumber} onChange={(value) => setSettings({ ...settings, mobileMoneyNumber: value })} maxLength={40} />
          <SettingsInput label="Mobile Money account name" value={settings.mobileMoneyAccountName} onChange={(value) => setSettings({ ...settings, mobileMoneyAccountName: value })} maxLength={100} />
          <SettingsInput label="WhatsApp number" value={settings.whatsAppNumber} onChange={(value) => setSettings({ ...settings, whatsAppNumber: value })} maxLength={40} />
          <SettingsInput label="Delivery information" value={settings.deliveryInformation} onChange={(value) => setSettings({ ...settings, deliveryInformation: value })} maxLength={500} />
          <label className="grid gap-1 text-xs font-medium sm:col-span-2">
            Shopping instructions
            <textarea className="min-h-20 rounded-control border border-border px-2 py-2 text-sm" maxLength={500} onChange={(event) => setSettings({ ...settings, shoppingInstructions: event.target.value })} value={settings.shoppingInstructions} />
          </label>
          <label className="grid gap-1 text-xs font-medium sm:col-span-2">
            Payment instructions
            <textarea className="min-h-20 rounded-control border border-border px-2 py-2 text-sm" maxLength={500} onChange={(event) => setSettings({ ...settings, paymentInstructions: event.target.value })} value={settings.paymentInstructions} />
          </label>
          <Button className="sm:col-span-2 sm:justify-self-start" disabled={isBusy} type="submit">Save business info</Button>
        </form>
        {formError && <p className="mt-2 text-sm text-error" role="alert">{formError}</p>}
        {savedNotice && <p className="mt-2 text-sm text-success" role="status">{savedNotice}</p>}
      </Card>
    </div>
  );
}

function CustomerActivityWorkspace({
  messages,
  reactions,
  claims,
  isLoading,
  error,
  sessionId,
  sessionStatus,
  sessionError,
}: {
  messages: NonNullable<ReturnType<typeof useSharedLiveOperations>["snapshot"]>["messages"];
  reactions: NonNullable<ReturnType<typeof useSharedLiveOperations>["snapshot"]>["reactions"];
  claims: NonNullable<ReturnType<typeof useSharedLiveOperations>["snapshot"]>["claims"];
  isLoading: boolean;
  error: string | null;
  sessionId: string | null;
  sessionStatus: "live" | "offline";
  sessionError: string | null;
}) {
  const customerMessages = messages.filter(
    (message) => message.actorRole === "customer" && !message.removedAt,
  );
  const customerReactions = reactions.filter(
    (reaction) => reaction.actorRole === "customer",
  );
  const customerIds = new Set(
    [...customerMessages, ...customerReactions, ...claims]
      .map((item) => item.customerId)
      .filter((customerId): customerId is string => customerId !== null),
  );
  const activity = [
    ...customerMessages.map((message) => ({
      id: message.id,
      sessionId: message.sessionId,
      tiktokName: message.authorName,
      kind: "Comment",
      detail: message.message,
      createdAt: message.createdAt,
    })),
    ...customerReactions.map((reaction) => ({
      id: reaction.id,
      sessionId: reaction.sessionId,
      tiktokName: reaction.authorName,
      kind: "Reaction",
      detail: reaction.emoji,
      createdAt: reaction.createdAt,
    })),
    ...claims.map((claim) => ({
      id: claim.id,
      sessionId: claim.sessionId,
      tiktokName: claim.tiktokName,
      kind: "W claim",
      detail: `${claim.status}${claim.garmentLabel ? ` · ${claim.garmentLabel}` : ""}`,
      createdAt: claim.updatedAt || claim.createdAt,
    })),
  ]
    .sort((left, right) => dateValue(right.createdAt) - dateValue(left.createdAt))
    .slice(0, 30);

  return (
    <div className="grid gap-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-heading text-base font-semibold">Customer participation</h2>
            <p className="mt-1 text-sm leading-6 text-secondary">
              Activity shown here comes from the shared comments, reactions, and claims data.
            </p>
          </div>
          <Badge variant={sessionError ? "error" : sessionStatus === "live" ? "success" : "neutral"}>
            {sessionError ? "Session unavailable" : sessionStatus.toUpperCase()}
          </Badge>
        </div>
        {sessionError && <p className="mt-3 text-sm text-error" role="alert">{sessionError}</p>}
        {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
        <dl className="mt-4 grid gap-3 sm:grid-cols-3">
          <ActivityCount label="Customer comments loaded" value={customerMessages.length} />
          <ActivityCount label="Customer reactions loaded" value={customerReactions.length} />
          <ActivityCount label="W claims returned" value={claims.length} />
          <ActivityCount label="Internal customer IDs recorded" value={customerIds.size} />
          <div className="rounded-control bg-soft-grey/60 px-3 py-2 sm:col-span-2">
            <dt className="text-xs text-muted">Current Premium Collections session</dt>
            <dd className="mt-1 break-all text-sm font-medium text-primary">
              {sessionId ?? (sessionError ? "Unavailable" : "No active session")}
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-xs leading-5 text-muted">
          These are loaded records, not viewer counts. The YouTube embed does
          not provide verified concurrent-audience analytics.
        </p>
      </Card>

      <Card>
        <h2 className="font-heading text-base font-semibold">Recent customer activity</h2>
        {isLoading && activity.length === 0 ? (
          <p className="mt-3 text-sm text-secondary">Loading customer activity…</p>
        ) : activity.length === 0 ? (
          <p className="mt-3 text-sm text-secondary">No customer activity is available.</p>
        ) : (
          <ul className="mt-4 grid gap-3">
            {activity.map((item) => (
              <li className="border-t border-border pt-3 first:border-0 first:pt-0" key={`${item.kind}:${item.id}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold">
                    {item.tiktokName} <span className="font-normal text-muted">· {item.kind}</span>
                  </p>
                  <time className="text-xs text-muted" dateTime={item.createdAt}>
                    {formatDate(item.createdAt)}
                  </time>
                </div>
                <p className="mt-1 break-words text-sm text-secondary">{item.detail}</p>
                <p className="mt-1 text-xs text-muted" title={item.sessionId}>
                  Live session {item.sessionId.slice(0, 8)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function ActivityCount({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-control bg-soft-grey/60 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 font-medium text-primary">{value.toLocaleString()}</dd>
    </div>
  );
}

function HistoryWorkspace({
  history,
  auditLogs,
  isLoading,
  error,
}: {
  history: NonNullable<ReturnType<typeof useSharedLiveOperations>["snapshot"]>["sessionHistory"];
  auditLogs: NonNullable<ReturnType<typeof useSharedLiveOperations>["snapshot"]>["auditLogs"];
  isLoading: boolean;
  error: string | null;
}) {
  return (
    <div className="grid gap-4">
      <Card>
        <h2 className="font-heading text-base font-semibold">Live-session history</h2>
        {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
        {history.length === 0 ? (
          <p className="mt-3 text-sm text-secondary">
            {isLoading ? "Loading history…" : "No session history is available in this storage mode."}
          </p>
        ) : (
          <ul className="mt-4 grid gap-3">
            {history.map((item) => (
              <li className="grid gap-1 border-t border-border pt-3 text-sm sm:grid-cols-[1fr_auto]" key={item.id}>
                <span>
                  Video {item.videoId} · started by{" "}
                  {item.startedByIdentity ?? item.startedBy.replace("-", " ")}
                  {item.endedByIdentity ? ` · ended by ${item.endedByIdentity}` : ""}
                </span>
                <span className="text-xs text-muted">
                  {formatDate(item.startedAt)}{item.endedAt ? ` — ${formatDate(item.endedAt)}` : " — still active"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <h2 className="font-heading text-base font-semibold">Administrative audit log</h2>
        {auditLogs.length === 0 ? (
          <p className="mt-3 text-sm text-secondary">No audit entries are available.</p>
        ) : (
          <ul className="mt-4 grid max-h-96 gap-3 overflow-y-auto">
            {auditLogs.map((entry) => (
              <li className="border-t border-border pt-3" key={entry.id}>
                <p className="text-sm font-medium">{entry.action.replaceAll(".", " ")}</p>
                <p className="mt-1 text-xs leading-5 text-muted">
                  {entry.actorIdentity ?? entry.actorRole.replace("-", " ")}{" "}
                  ({entry.actorRole.replace("-", " ")}) · {entry.resourceType} · {formatDate(entry.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function SettingsInput({
  label,
  value,
  onChange,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
}) {
  return (
    <label className="grid gap-1 text-xs font-medium">
      {label}
      <input
        className="min-h-10 rounded-control border border-border px-2 text-sm"
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      />
    </label>
  );
}

function formatDate(value: string | null | undefined) {
  if (!value) {
    return "Unavailable";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unavailable" : date.toLocaleString();
}

function dateValue(value: string) {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}
