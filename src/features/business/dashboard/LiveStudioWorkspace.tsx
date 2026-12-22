import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import {
  Camera,
  LogOut,
  Radio,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { useVisualViewport } from "../../../hooks/useVisualViewport";
import { setPwaUpdateDeferred } from "../../pwa/registerServiceWorker";
import { CustomerCommentsPanel } from "../../customer/components/CustomerCommentsPanel";
import {
  REACTION_OPTIONS,
  type LiveComment,
  type LiveReaction,
  type ReactionEmoji,
} from "../../customer/types";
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
  useSharedLiveOperations,
} from "../../live/useSharedLiveOperations";
import { reportYouTubePlayerReadiness } from "../../live/youtubePlayerReadiness";
import { LiveViewerModerationWorkspace } from "../../live/LiveViewerModerationWorkspace";
import { useDashboardLivePresence } from "../../live/useDashboardLivePresence";
import type { YouTubePlayer } from "../../live/youtubeIframeApi";
import { LiveControlDrawer } from "../../live/LiveControlDrawer";
import {
  announceLiveControlPanel,
  useCloseWhenAnotherLiveControlPanelOpens,
} from "../../live/LiveControlPanelCoordination";
import { normalizeUserFacingError } from "../../../shared/userFacingError.js";
import { StreamAppearancePanel } from "../../live/StreamAppearancePanel";
import { DEFAULT_STREAM_APPEARANCE } from "../../live/sharedLiveSessionContext";
import { LiveShareButton } from "../../customer/components/LiveShareButton";
import { LocalCameraPreview } from "./LocalCameraPreview";
import {
  isNativePublisherAvailable,
  nativePublisher,
  type NativeBeautyStatus,
  type NativePublishingStatus,
  type NativeSkinBeautySettings,
} from "../../live/nativePublisher";
import {
  getYouTubePublisherReadiness,
  startNativeLiveBroadcast,
  stopAndEndNativeLiveBroadcast,
  stopNativePublishing,
  type YouTubePublisherReadiness,
} from "../../live/nativeLiveBroadcast";
import { waitForYouTubeBroadcastLive } from "../../live/youtubeBroadcastActivation.js";

type LiveStudioWorkspaceProps = {
  onLogout: () => void;
  onBack: () => void;
  onClosePreLive: () => void;
};

const SKIN_BEAUTY_STORAGE_KEY = "premium-collections:android-skin-beauty";
const DEFAULT_SKIN_BEAUTY: NativeSkinBeautySettings = {
  smoothing: 0,
  blemishReduction: 0,
};

function readSkinBeautySettings(): {
  settings: NativeSkinBeautySettings;
  error: string | null;
} {
  if (!isNativePublisherAvailable()) {
    return { settings: DEFAULT_SKIN_BEAUTY, error: null };
  }
  try {
    const stored = window.localStorage.getItem(SKIN_BEAUTY_STORAGE_KEY);
    if (!stored) return { settings: DEFAULT_SKIN_BEAUTY, error: null };
    const value: unknown = JSON.parse(stored);
    if (
      typeof value !== "object" ||
      value === null ||
      !("smoothing" in value) ||
      !("blemishReduction" in value) ||
      typeof value.smoothing !== "number" ||
      typeof value.blemishReduction !== "number" ||
      !Number.isInteger(value.smoothing) ||
      !Number.isInteger(value.blemishReduction) ||
      value.smoothing < 0 ||
      value.smoothing > 100 ||
      value.blemishReduction < 0 ||
      value.blemishReduction > 100
    ) {
      return {
        settings: DEFAULT_SKIN_BEAUTY,
        error: "Saved Android skin settings were invalid; defaults are in use.",
      };
    }
    return {
      settings: {
        smoothing: value.smoothing,
        blemishReduction: value.blemishReduction,
      },
      error: null,
    };
  } catch {
    return {
      settings: DEFAULT_SKIN_BEAUTY,
      error: "Android skin settings could not be read from local storage.",
    };
  }
}

export function LiveStudioWorkspace({
  onLogout,
  onClosePreLive,
}: LiveStudioWorkspaceProps) {
  const {
    connection,
    error: backendError,
    markEnded,
    updateConnection,
    verifyConnection,
  } = useSharedYouTubeConnection();
  const liveSession = useSharedLiveSession();
  const videoId = connection?.videoId ?? null;
  const sessionStartBlockedReason =
    getSessionStartBlockedReason(connection);
  const [isUpdatingSession, setIsUpdatingSession] = useState(false);
  const sessionActionInFlightRef = useRef(false);
  const [connectionActionError, setConnectionActionError] = useState<string | null>(
    null,
  );
  const endedVideoId = useRef<string | null>(null);
  const [sessionActionError, setSessionActionError] = useState<string | null>(
    null,
  );
  const [publisherStatus, setPublisherStatus] =
    useState<NativePublishingStatus>({
      status: "idle",
      message: "Native publisher is idle.",
    });
  useEffect(() => {
    if (!isNativePublisherAvailable()) return;
    let active = true;
    let subscription: { remove(): Promise<void> } | null = null;
    void nativePublisher
      .addListener("publishingStatus", (status) => {
        if (active) setPublisherStatus(status);
      })
      .then((registered) => {
        subscription = registered;
        if (!active) void registered.remove();
      })
      .catch((error: unknown) => {
        if (active) {
          setPublisherStatus({
            status: "failed",
            message: normalizeUserFacingError(
              error,
              "Native publisher status could not be monitored.",
            ),
          });
        }
      });
    void nativePublisher
      .getStatus()
      .then((status) => {
        if (active) setPublisherStatus(status);
      })
      .catch((error: unknown) => {
        if (active) {
          setPublisherStatus({
            status: "failed",
            message: normalizeUserFacingError(
              error,
              "Native publisher status could not be read.",
            ),
          });
        }
      });
    return () => {
      active = false;
      if (subscription) void subscription.remove();
    };
  }, []);
  useEffect(() => {
    setPwaUpdateDeferred("business-studio", Boolean(videoId));
    return () => setPwaUpdateDeferred("business-studio", false);
  }, [videoId]);

  const handleSessionAction = async (
    action: "start" | "end",
    skinBeauty?: NativeSkinBeautySettings,
  ): Promise<boolean> => {
    if (sessionActionInFlightRef.current) return false;
    setSessionActionError(null);
    if (
      liveSession.isLoading ||
      liveSession.error ||
      !liveSession.session
    ) {
      setSessionActionError(
        "The Premium Collections app-session status is unavailable. Refresh it before changing the session.",
      );
      return false;
    }
    const nativeAndroidStart =
      action === "start" && isNativePublisherAvailable();
    if (action === "start" && !nativeAndroidStart && sessionStartBlockedReason) {
      setSessionActionError(sessionStartBlockedReason);
      return false;
    }
    sessionActionInFlightRef.current = true;
    setIsUpdatingSession(true);
    try {
      if (action === "start") {
        if (nativeAndroidStart) {
          const token = getDemoSessionToken();
          const appearance =
            liveSession.session?.appearance ?? DEFAULT_STREAM_APPEARANCE;
          setPublisherStatus({
            status: "connecting",
            message: "Preparing native camera and microphone publishing.",
          });
          await new Promise<void>((resolve) => {
            window.requestAnimationFrame(() => {
              window.requestAnimationFrame(() => resolve());
            });
          });
          const broadcast = await startNativeLiveBroadcast(
            token,
            appearance,
            skinBeauty ?? { smoothing: 0, blemishReduction: 0 },
            setPublisherStatus,
          );
          try {
            let firstVerification = true;
            const updated = await waitForYouTubeBroadcastLive(
              () => {
                if (firstVerification) {
                  firstVerification = false;
                  return updateConnection(
                    `https://youtu.be/${broadcast.videoId}`,
                    token,
                  );
                }
                return verifyConnection(token);
              },
              broadcast.videoId,
            );
            if (updated.verification.status !== "live") {
              throw new Error(
                updated.verification.status === "ended"
                  ? "YouTube reports that the new broadcast has already ended."
                  : updated.verification.status === "unavailable"
                    ? "YouTube could not verify that the new broadcast is available to viewers."
                    : "YouTube did not confirm the new broadcast as live within 60 seconds.",
              );
            }
            try {
              await liveSession.startSession(token);
            } catch (startError) {
              try {
                await liveSession.startSession(token);
              } catch {
                throw startError;
              }
            }
          } catch (error) {
            let cleanupFailure: string | null = null;
            try {
              await stopAndEndNativeLiveBroadcast(
                token,
                broadcast.broadcastId,
                broadcast.attemptId,
              );
            } catch (cleanupError) {
              cleanupFailure = normalizeUserFacingError(
                cleanupError,
                "The failed YouTube broadcast could not be safely ended.",
              );
            }
            if (cleanupFailure) {
              throw new Error(
                `${normalizeUserFacingError(
                  error,
                  "The Premium Collections session could not be started.",
                )} ${cleanupFailure}`,
                { cause: error },
              );
            }
            throw error;
          }
        } else {
          await liveSession.startSession(getDemoSessionToken());
        }
      } else {
        if (isNativePublisherAvailable()) {
          await stopNativePublishing(liveSession.session.videoId);
        }
        const ended = await liveSession.endSession(
          getDemoSessionToken(),
          liveSession.session.sessionId,
        );
        if (ended.youtubeBroadcastEnd?.status === "failed") {
          setSessionActionError(
            ended.youtubeBroadcastEnd.error ??
              "The app session ended, but YouTube could not confirm broadcast termination. End it in YouTube Studio.",
          );
        }
      }
      return true;
    } catch (error) {
      if (nativeAndroidStart) {
        setPublisherStatus({
          status: "failed",
          message: normalizeUserFacingError(
            error,
            "The native broadcast could not be started.",
          ),
        });
      }
      setSessionActionError(
        normalizeUserFacingError(
          error,
          "The Premium Collections session could not be updated.",
        ),
      );
      return false;
    } finally {
      sessionActionInFlightRef.current = false;
      setIsUpdatingSession(false);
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
      onSessionAction={handleSessionAction}
      onClearSessionActionError={() => setSessionActionError(null)}
      onSetSessionActionError={setSessionActionError}
      onClosePreLive={onClosePreLive}
      onLogout={onLogout}
      onPublisherStatus={setPublisherStatus}
      connectionActionError={connectionActionError ?? backendError}
      onPlaybackStatusChange={handlePlaybackStatusChange}
      publisherStatus={publisherStatus}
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
      onUpdateAppearance={async (appearance) => {
        if (
          isNativePublisherAvailable() &&
          ["connecting", "publishing", "reconnecting"].includes(
            publisherStatus.status,
          )
        ) {
          await nativePublisher.updateAppearance(appearance);
        }
        await liveSession.updateAppearance(
          appearance,
          getDemoSessionToken(),
        );
      }}
    />
  );
}

export function ConnectedLiveStudio({
  isUpdatingSession,
  canStartSession,
  onSessionAction,
  onClearSessionActionError,
  onSetSessionActionError,
  onClosePreLive,
  onLogout,
  onPublisherStatus,
  connectionActionError,
  onPlaybackStatusChange,
  connectionGeneration,
  publisherStatus,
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
  onSessionAction: (
    action: "start" | "end",
    skinBeauty?: NativeSkinBeautySettings,
  ) => Promise<boolean>;
  onClosePreLive: () => void;
  onLogout: () => void;
  onPublisherStatus: (status: NativePublishingStatus) => void;
  connectionActionError: string | null;
  onPlaybackStatusChange: (
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    connectionGeneration?: number,
    readinessEpoch?: number,
  ) => void;
  connectionGeneration: number;
  publisherStatus: NativePublishingStatus;
  isLiveBroadcast: boolean;
  session: ReturnType<typeof useSharedLiveSession>["session"];
  sessionActionError: string | null;
  sessionError: string | null;
  sessionLoading: boolean;
  videoId: string | null;
  onClearSessionActionError?: () => void;
  onSetSessionActionError?: (error: string) => void;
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
  const [initialSkinBeauty] = useState(readSkinBeautySettings);
  const [skinBeauty, setSkinBeauty] = useState(initialSkinBeauty.settings);
  const [skinBeautyError, setSkinBeautyError] = useState(
    initialSkinBeauty.error,
  );
  const [skinBeautyStatus, setSkinBeautyStatus] =
    useState<NativeBeautyStatus>({
      status: "off",
      message: "Skin retouching is off.",
    });
  const [publisherReadiness, setPublisherReadiness] =
    useState<YouTubePublisherReadiness>({
      ready: false,
      connectionStatus: "checking",
      channelTitle: null,
      errorCode: null,
      message: "Checking YouTube publishing readiness.",
    });
  const nativePreviewRef = useRef<HTMLDivElement>(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [isEndConfirmationOpen, setIsEndConfirmationOpen] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [tapLikeError, setTapLikeError] = useState<string | null>(null);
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
  useEffect(() => {
    if (!isNativePublisherAvailable()) return undefined;
    let active = true;
    let subscription: { remove(): Promise<void> } | null = null;
    void nativePublisher
      .addListener("beautyStatus", (status) => {
        if (active) setSkinBeautyStatus(status);
      })
      .then((registered) => {
        subscription = registered;
        if (!active) void registered.remove();
      })
      .catch((error: unknown) => {
        if (active) {
          setSkinBeautyError(
            normalizeUserFacingError(
              error,
              "On-device skin-processing status could not be monitored.",
            ),
          );
        }
      });
    void nativePublisher
      .getBeautyStatus()
      .then((status) => {
        if (active) setSkinBeautyStatus(status);
      })
      .catch((error: unknown) => {
        if (active) {
          setSkinBeautyError(
            normalizeUserFacingError(
              error,
              "On-device skin-processing status could not be read.",
            ),
          );
        }
      });
    return () => {
      active = false;
      if (subscription) void subscription.remove();
    };
  }, []);
  useEffect(() => {
    if (!isEndConfirmationOpen) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isUpdatingSession) {
        event.preventDefault();
        setIsEndConfirmationOpen(false);
        closeButtonRef.current?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isEndConfirmationOpen, isUpdatingSession]);
  const operations = useSharedLiveOperations({
    token: getDemoSessionToken(),
    enabled: true,
  });
  const [isSavingContent, setIsSavingContent] = useState(false);
  const [activePanel, setActivePanel] = useState<
    "moderation" | "appearance" | null
  >(null);
  const [appearanceDraft, setAppearanceDraft] = useState(
    session?.appearance ?? DEFAULT_STREAM_APPEARANCE,
  );
  const [appearanceDirty, setAppearanceDirty] = useState(false);
  const [appearanceSaving, setAppearanceSaving] = useState(false);
  const [appearanceError, setAppearanceError] = useState<string | null>(null);
  const [focusedAppearanceControl, setFocusedAppearanceControl] = useState<
    "saturation" | "clarity" | null
  >(null);
  const appearanceRestoreTimer = useRef<number | null>(null);
  const panelGroupId = useId();
  const activePanelId = activePanel
    ? `${panelGroupId}-${activePanel}`
    : `${panelGroupId}-closed`;
  const clearAppearanceRestoreTimer = useCallback(() => {
    if (appearanceRestoreTimer.current !== null) {
      window.clearTimeout(appearanceRestoreTimer.current);
      appearanceRestoreTimer.current = null;
    }
  }, []);
  const closeActivePanel = useCallback(() => {
    clearAppearanceRestoreTimer();
    setFocusedAppearanceControl(null);
    setActivePanel(null);
  }, [clearAppearanceRestoreTimer]);
  useCloseWhenAnotherLiveControlPanelOpens(
    activePanelId,
    activePanel !== null,
    closeActivePanel,
  );
  useEffect(() => {
    let active = true;
    void getYouTubePublisherReadiness(getDemoSessionToken())
      .then((readiness) => {
        if (active) setPublisherReadiness(readiness);
      })
      .catch((error: unknown) => {
        if (active) {
          setPublisherReadiness({
            ready: false,
            connectionStatus: "error",
            channelTitle: null,
            errorCode: null,
            message: normalizeUserFacingError(
              error,
              "YouTube publishing readiness could not be checked. Try again or contact the Developer.",
            ),
          });
        }
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(
    () => () => clearAppearanceRestoreTimer(),
    [clearAppearanceRestoreTimer],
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
  const comments: LiveComment[] = (operations.snapshot?.messages ?? [])
    .filter((message) => message.removedAt === null)
    .map((message) => ({
      id: message.id,
      tiktokName: message.authorName,
      message: message.message,
      createdAt: Date.parse(message.createdAt),
      isOwn: message.actorRole === "business-owner",
    }));
  const reactions: LiveReaction[] = (
    operations.snapshot?.reactions ?? []
  ).flatMap((reaction) =>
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
  const isSessionVerified = Boolean(
    session && !sessionLoading && !sessionError,
  );
  const isSessionLive = isSessionVerified && session?.status === "live";
  const isLiveInterface = isSessionLive;
  const useLegacyYouTubePreview =
    new URLSearchParams(window.location.search).get("preview") === "youtube";
  const nativeAndroidPublisherAvailable = isNativePublisherAvailable();
  const nativePreviewVisible =
    isNativePublisherAvailable() &&
    !isLiveInterface &&
    ["preview", "connecting", "publishing", "reconnecting"].includes(
      publisherStatus.status,
    );
  const nativePublisherIsStartingOrPublishing = [
    "connecting",
    "publishing",
    "reconnecting",
  ].includes(publisherStatus.status);
  const nativePreviewSettingsRef = useRef({
    appearance: appearanceDraft,
    skinBeauty,
  });
  useEffect(() => {
    nativePreviewSettingsRef.current = {
      appearance: appearanceDraft,
      skinBeauty,
    };
  }, [appearanceDraft, skinBeauty]);

  useEffect(() => {
    if (
      !nativeAndroidPublisherAvailable ||
      isSessionLive ||
      useLegacyYouTubePreview
    ) {
      return undefined;
    }
    let active = true;
    const startPreview = async () => {
      try {
        await nativePublisher.requestCameraPreviewPermission();
        if (!active) return;
        const settings = nativePreviewSettingsRef.current;
        const status = await nativePublisher.startPreview({
          saturation: settings.appearance.saturation,
          clarity: settings.appearance.clarity,
          skinSmoothing: settings.skinBeauty.smoothing,
          blemishReduction: settings.skinBeauty.blemishReduction,
        });
        if (active) onPublisherStatus(status);
      } catch (error) {
        if (active) {
          onSetSessionActionError?.(
            normalizeUserFacingError(
              error,
              "The native camera preview could not be started.",
            ),
          );
        }
      }
    };
    void startPreview();
    return () => {
      active = false;
      void nativePublisher.stopPreview().catch((error: unknown) =>
        onSetSessionActionError?.(
          normalizeUserFacingError(
            error,
            "The native camera preview could not be stopped.",
          ),
        ),
      );
    };
  }, [
    isSessionLive,
    nativeAndroidPublisherAvailable,
    onPublisherStatus,
    onSetSessionActionError,
    useLegacyYouTubePreview,
  ]);

  useEffect(() => {
    if (
      !nativeAndroidPublisherAvailable ||
      publisherStatus.status !== "preview"
    ) {
      return;
    }
    void Promise.all([
      nativePublisher.updateAppearance({
        saturation: appearanceDraft.saturation,
        clarity: appearanceDraft.clarity,
      }),
      nativePublisher.updateSkinBeauty({
        skinSmoothing: skinBeauty.smoothing,
        blemishReduction: skinBeauty.blemishReduction,
      }),
    ]).catch((error: unknown) =>
      onSetSessionActionError?.(
        normalizeUserFacingError(
          error,
          "The native camera preview appearance could not be updated.",
        ),
      ),
    );
  }, [
    appearanceDraft.clarity,
    appearanceDraft.saturation,
    nativeAndroidPublisherAvailable,
    onSetSessionActionError,
    publisherStatus.status,
    skinBeauty.blemishReduction,
    skinBeauty.smoothing,
  ]);

  useEffect(() => {
    if (!nativePreviewVisible) return undefined;
    document.documentElement.classList.add("pc-native-camera-preview");
    return () =>
      document.documentElement.classList.remove("pc-native-camera-preview");
  }, [nativePreviewVisible]);

  useEffect(() => {
    if (!isNativePublisherAvailable()) return undefined;
    const updatePreviewBounds = () => {
      const element = nativePreviewRef.current;
      if (!element || !nativePreviewVisible) {
        void nativePublisher
          .updatePreviewBounds({
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            visible: false,
          })
          .catch((error: unknown) =>
            onSetSessionActionError?.(
              normalizeUserFacingError(
                error,
                "The native camera preview could not be hidden.",
              ),
            ),
          );
        return;
      }
      const bounds = element.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      void nativePublisher
        .updatePreviewBounds({
          x: bounds.left,
          y: bounds.top,
          width: bounds.width,
          height: bounds.height,
          visible: true,
        })
        .catch((error: unknown) =>
          onSetSessionActionError?.(
            normalizeUserFacingError(
              error,
              "The native camera preview could not be displayed.",
            ),
          ),
        );
    };
    const element = nativePreviewRef.current;
    const resizeObserver = element ? new ResizeObserver(updatePreviewBounds) : null;
    if (element && resizeObserver) resizeObserver.observe(element);
    window.addEventListener("resize", updatePreviewBounds);
    window.addEventListener("scroll", updatePreviewBounds, true);
    window.visualViewport?.addEventListener("resize", updatePreviewBounds);
    window.visualViewport?.addEventListener("scroll", updatePreviewBounds);
    updatePreviewBounds();
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updatePreviewBounds);
      window.removeEventListener("scroll", updatePreviewBounds, true);
      window.visualViewport?.removeEventListener("resize", updatePreviewBounds);
      window.visualViewport?.removeEventListener("scroll", updatePreviewBounds);
      void nativePublisher
        .updatePreviewBounds({
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          visible: false,
        })
        .catch((error: unknown) =>
          onSetSessionActionError?.(
            normalizeUserFacingError(
              error,
              "The native camera preview could not be hidden.",
            ),
          ),
        );
    };
  }, [nativePreviewVisible, onSetSessionActionError]);
  const backendPlaybackReady =
    session?.playbackStatus === "playing" ||
    session?.playbackStatus === "ready";
  const canStartNativeBroadcast = Boolean(
    nativeAndroidPublisherAvailable &&
      publisherReadiness.ready &&
      isSessionVerified &&
      session?.status === "offline",
  );
  const canOpenExistingLiveSession = Boolean(
    canStartSession &&
      playerReady &&
      playback.status === "playing" &&
      backendPlaybackReady,
  );
  const canGoLive =
    (canStartNativeBroadcast || canOpenExistingLiveSession) &&
    !sessionLoading &&
    !sessionError &&
    !isUpdatingSession;
  const displayedViewerCount = operations.snapshot?.viewerCount ?? null;
  const studioAppearance = appearanceDraft;
  const liveStatus =
    playback.status === "ended"
      ? "ended"
      : sessionLoading
        ? "checking"
        : sessionError || !session
          ? "unavailable"
          : session.status;
  const connectedChannelLabel = publisherReadiness.channelTitle
    ? `YouTube is connected to ${publisherReadiness.channelTitle}.`
    : publisherReadiness.message;
  const browserPublishingGuidance =
    "This browser cannot publish a new camera and microphone broadcast. Open Premium Collections on the Android app to go live.";
  const browserStartStatus = canOpenExistingLiveSession
    ? `${connectedChannelLabel} GO LIVE opens the shopping session for the verified broadcast; it does not start YouTube. ${browserPublishingGuidance}`
    : videoId
      ? `${connectedChannelLabel} ${
          !canStartSession
            ? "The existing YouTube broadcast must be verified before opening the shopping room."
            : !playerReady || playback.status !== "playing"
              ? "The existing YouTube playback must be confirmed before opening the shopping room."
              : "Waiting for YouTube playback readiness confirmation."
        } ${browserPublishingGuidance}`
      : `${connectedChannelLabel} ${browserPublishingGuidance}`;
  const startStatus = sessionLoading
    ? "Checking your live session…"
    : sessionError
      ? "Live session status is unavailable."
      : nativeAndroidPublisherAvailable
        ? publisherReadiness.connectionStatus === "checking"
          ? "Checking the designated YouTube channel before preparing publishing."
          : !publisherReadiness.ready
            ? publisherReadiness.message
            : publisherStatus.status === "failed"
              ? publisherStatus.message
              : publisherStatus.status === "publishing"
                ? "Native publishing is connected. Waiting for YouTube to confirm the broadcast."
                : `GO LIVE starts a fresh YouTube broadcast on the developer-connected channel${publisherReadiness.channelTitle ? ` ${publisherReadiness.channelTitle}` : ""}.`
        : browserStartStatus;

  const handlePlayerReady = (player: YouTubePlayer | null) => {
    setPlayerReady(Boolean(player));
  };

  const closePreLiveStudio = async () => {
    if (isUpdatingSession || nativePublisherIsStartingOrPublishing) {
      return;
    }
    if (nativeAndroidPublisherAvailable) {
      try {
        await nativePublisher.stopPreview();
      } catch (error) {
        onSetSessionActionError?.(
          normalizeUserFacingError(
            error,
            "The native camera preview could not be stopped.",
          ),
        );
        return;
      }
    }
    onClosePreLive();
  };

  const signOutOwner = async () => {
    if (isUpdatingSession || nativePublisherIsStartingOrPublishing) {
      return;
    }
    if (nativeAndroidPublisherAvailable) {
      try {
        await nativePublisher.stopPreview();
      } catch (error) {
        onSetSessionActionError?.(
          normalizeUserFacingError(
            error,
            "The native camera preview could not be stopped.",
          ),
        );
        return;
      }
    }
    await onLogout();
  };

  async function runContentAction<T>(action: () => Promise<T>): Promise<T> {
    setIsSavingContent(true);
    try {
      return await action();
    } finally {
      setIsSavingContent(false);
    }
  }

  const togglePanel = (panel: "moderation" | "appearance") => {
    const nextPanel = activePanel === panel ? null : panel;
    if (nextPanel) {
      announceLiveControlPanel(`${panelGroupId}-${nextPanel}`);
    }
    if (nextPanel !== "appearance") {
      clearAppearanceRestoreTimer();
      setFocusedAppearanceControl(null);
    }
    setActivePanel(nextPanel);
  };

  const startAppearanceAdjustment = (
    control: "saturation" | "clarity",
  ) => {
    clearAppearanceRestoreTimer();
    setFocusedAppearanceControl(control);
  };

  const updateSkinBeauty = (
    control: keyof NativeSkinBeautySettings,
    value: number,
  ) => {
    const next = {
      ...skinBeauty,
      [control]: Math.max(0, Math.min(100, Math.round(value))),
    };
    setSkinBeauty(next);
    setSkinBeautyError(null);
    try {
      window.localStorage.setItem(
        SKIN_BEAUTY_STORAGE_KEY,
        JSON.stringify(next),
      );
    } catch (error) {
      setSkinBeautyError(
        normalizeUserFacingError(
          error,
          "Android skin settings could not be saved on this device.",
        ),
      );
    }
    if (isNativePublisherAvailable()) {
      void nativePublisher.updateSkinBeauty({
        skinSmoothing: next.smoothing,
        blemishReduction: next.blemishReduction,
      }).catch((error: unknown) =>
        setSkinBeautyError(
          normalizeUserFacingError(
            error,
            "The native skin-retouching settings could not be updated.",
          ),
        ),
      );
    }
  };

  const endAppearanceAdjustment = (
    control: "saturation" | "clarity",
  ) => {
    clearAppearanceRestoreTimer();
    appearanceRestoreTimer.current = window.setTimeout(() => {
      setFocusedAppearanceControl((current) =>
        current === control ? null : current,
      );
      appearanceRestoreTimer.current = null;
    }, 2_000);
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
  const addComment = async (message: string, requestId: string) => {
    await operations.sendMessage(message, "Premium Collections", requestId);
    return true;
  };
  const handleLiveVideoTap = async (event: MouseEvent<HTMLElement>) => {
    const target = event.target;
    if (
      !isSessionLive ||
      operations.isLoading ||
      !(target instanceof Element) ||
      !target.closest(".studio-video-frame") ||
      target.closest(
        "button, a, input, textarea, select, form, [role='button'], [contenteditable='true']",
      )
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
      await operations.sendLike();
    } catch (error) {
      setTapLikeError(
        normalizeUserFacingError(error, "Your like could not be sent."),
      );
    }
  };

  return (
    <div
      className={`studio-live-shell owner-live-studio bg-charcoal text-white ${
        isLiveInterface ? "owner-live-studio--active" : "owner-live-studio--prelive"
      }${
        focusedAppearanceControl
          ? " owner-live-studio--appearance-adjusting"
          : ""
      }${nativePreviewVisible ? " owner-live-studio--native-publishing" : ""}`}
      data-live-state={isSessionLive ? "active" : "prelive"}
    >
      {(connectionActionError ||
        (!isEndConfirmationOpen && sessionActionError) ||
        sessionError) && (
        <div
          className="absolute inset-x-3 top-16 z-30 mx-auto flex max-w-md items-start gap-2 rounded-control border border-red-200/15 bg-red-950/75 px-3 py-2 text-xs leading-4 text-red-50 shadow-soft backdrop-blur-md"
          role="alert"
        >
          <p className="min-w-0 flex-1">
            {connectionActionError ?? sessionActionError ?? sessionError}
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
              className={`live-tap-heart ${
                heart.symbol === "💸"
                  ? "live-tap-heart--money"
                  : `live-tap-heart--${(heart.id + index) % 4}`
              }`}
              key={heart.id}
              onAnimationEnd={() =>
                setTapHearts((current) =>
                  current.filter((item) => item.id !== heart.id),
                )
              }
              style={{ ...heart.style, left: heart.x, top: heart.y }}
            >
              {heart.symbol}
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
        <button
          aria-label={
            isLiveInterface
              ? "End your live"
              : nativePublisherIsStartingOrPublishing
                ? "Wait for the broadcast to finish starting"
                : "Close live studio and return to Owner sign-in"
          }
          className="owner-live-studio__close"
          disabled={
            isUpdatingSession ||
            (!isLiveInterface && nativePublisherIsStartingOrPublishing)
          }
          ref={closeButtonRef}
          onClick={() => {
            if (isLiveInterface) {
              onClearSessionActionError?.();
              setIsEndConfirmationOpen(true);
              return;
            }
            void closePreLiveStudio();
          }}
          type="button"
        >
          <X aria-hidden="true" size={16} />
        </button>
        {!isLiveInterface && !useLegacyYouTubePreview && (
          <button
            aria-label="Sign out of Business Owner access"
            className="owner-live-studio__logout"
            disabled={
              isUpdatingSession || nativePublisherIsStartingOrPublishing
            }
            onClick={() => void signOutOwner()}
            title="Sign out"
            type="button"
          >
            <LogOut aria-hidden="true" size={17} />
          </button>
        )}
        <section
          aria-label={
            isLiveInterface
              ? "Live host studio"
              : "Prepare live studio"
          }
          className="studio-live-layout"
          onClick={(event) => void handleLiveVideoTap(event)}
        >
          {isLiveInterface || useLegacyYouTubePreview ? (
            <LiveBroadcastFrame
              appearance={studioAppearance}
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
          ) : nativeAndroidPublisherAvailable ? (
            <div
              className="owner-local-camera-preview"
              ref={nativePreviewRef}
            >
              {!["preview", "publishing"].includes(publisherStatus.status) && (
                <div
                  aria-live="polite"
                  className="owner-local-camera-preview__state"
                  role="status"
                >
                  <span aria-hidden="true" className="owner-local-camera-preview__icon">
                    <Radio size={25} strokeWidth={1.6} />
                  </span>
                  <p>
                    {publisherStatus.status === "idle"
                      ? "Ready to publish from this Android device"
                      : publisherStatus.status === "failed"
                        ? "Native publisher needs attention"
                        : publisherStatus.message}
                  </p>
                  <span>
                    {publisherStatus.status === "idle" ||
                    publisherStatus.status === "failed"
                      ? "This local camera preview does not create a YouTube broadcast. Microphone and publishing start only after GO LIVE."
                      : "Preparing the native camera and microphone for YouTube."}
                  </span>
                </div>
              )}
              <div
                aria-label="Native camera and appearance controls"
                className="owner-local-camera-preview__controls"
                role="group"
              >
                <div className="owner-local-camera-preview__control-slot owner-local-camera-preview__control-slot--switch">
                  <button
                    aria-label="Switch camera"
                    className="owner-local-camera-preview__control owner-local-camera-preview__control--switch"
                    disabled={
                      !["preview", "connecting", "publishing", "reconnecting"].includes(
                        publisherStatus.status,
                      )
                    }
                    onClick={() =>
                      void nativePublisher.switchCamera().catch((error: unknown) =>
                        onSetSessionActionError?.(
                          normalizeUserFacingError(
                            error,
                            "The native camera could not be switched.",
                          ),
                        ),
                      )
                    }
                    title="Switch camera"
                    type="button"
                  >
                    <Camera aria-hidden="true" size={20} />
                  </button>
                </div>
                <div className="owner-local-camera-preview__control-slot owner-local-camera-preview__control-slot--appearance">
                  <button
                    aria-controls={`${panelGroupId}-appearance`}
                    aria-expanded={activePanel === "appearance"}
                    aria-label="Stream Appearance"
                    className={`owner-local-camera-preview__control owner-local-camera-preview__control--appearance${
                      activePanel === "appearance" ? " is-active" : ""
                    }`}
                    onClick={() => togglePanel("appearance")}
                    title="Stream Appearance"
                    type="button"
                  >
                    <SlidersHorizontal
                      aria-hidden="true"
                      size={20}
                      strokeWidth={1.8}
                    />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <LocalCameraPreview
              appearance={studioAppearance}
              appearancePanelId={`${panelGroupId}-appearance`}
              isAppearanceOpen={activePanel === "appearance"}
              onOpenAppearance={() => togglePanel("appearance")}
              showSetupControls
            />
          )}
          {isLiveInterface && (
            <LiveRoomInfoPanel
              announcements={operations.snapshot?.announcements ?? null}
              activitySnapshot={operations.snapshot}
              className="studio-comments-panel"
              liveStatus={liveStatus}
              likeCount={operations.likeCount}
              likeAggregationAvailable={
                operations.snapshot?.likeAggregationAvailable ?? true
              }
              onLike={
                !operations.isLoading
                  ? () => operations.sendLike().then(() => undefined)
                  : undefined
              }
              playbackLabel={getYouTubePlaybackLabel(playback.status)}
              overlays={pinnedOverlays}
              statusMessage={null}
              viewerCount={operations.snapshot?.viewerCount ?? null}
              viewers={operations.snapshot?.viewers ?? []}
            >
              {operations.error && (
                <p className="mb-2 text-sm text-red-100" role="alert">
                  {operations.error}
                </p>
              )}
              <CustomerCommentsPanel
                comments={comments}
                customerName="Premium Collections"
                identityLabel="Live comments"
                roseCount={operations.snapshot?.roseCount ?? null}
                isBusy={operations.isLoading || isSavingContent}
                interactionDisabledMessage="Comments are read-only in the Business Owner live view."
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
          {!isSessionLive && useLegacyYouTubePreview && (
            <p className="owner-live-studio__preview-note">
              This is the existing YouTube playback preview, not your local camera.
            </p>
          )}
        </section>

        {isLiveInterface && (
          <div className="owner-live-studio__bottom-overlay">
            <div className="owner-live-studio__bottom-row">
              <nav
                aria-label="Live controls"
                className="owner-live-studio__settings"
              >
                <button
                  aria-label="Moderation"
                  data-tooltip="Moderation"
                  aria-controls={`${panelGroupId}-moderation`}
                  aria-expanded={activePanel === "moderation"}
                  className={`owner-live-studio__setting ${
                    activePanel === "moderation" ? "is-active" : ""
                  }`}
                  onClick={() => togglePanel("moderation")}
                  title="Moderation"
                  type="button"
                >
                  <ShieldAlert aria-hidden="true" size={19} />
                </button>
                <button
                  aria-label="Stream Appearance"
                  data-tooltip="Stream Appearance"
                  aria-controls={`${panelGroupId}-appearance`}
                  aria-expanded={activePanel === "appearance"}
                  className={`owner-live-studio__setting ${
                    activePanel === "appearance" ? "is-active" : ""
                  }`}
                  onClick={() => togglePanel("appearance")}
                  title="Stream Appearance"
                  type="button"
                >
                  <SlidersHorizontal aria-hidden="true" size={19} />
                </button>
                <div
                  className="owner-live-studio__share-control"
                  data-tooltip="Share Live"
                  title="Share Live"
                >
                  <LiveShareButton
                    sessionId={session?.sessionId ?? null}
                    videoId={videoId}
                  />
                </div>
              </nav>
            </div>
          </div>
        )}

        {!isSessionLive && useLegacyYouTubePreview && (
          <nav
            aria-label="Studio settings"
            className="owner-live-studio__settings"
          >
            <button
              aria-controls={`${panelGroupId}-appearance`}
              aria-expanded={activePanel === "appearance"}
              className={`owner-live-studio__setting ${
                activePanel === "appearance" ? "is-active" : ""
              }`}
              onClick={() => togglePanel("appearance")}
              type="button"
            >
              <SlidersHorizontal aria-hidden="true" size={19} />
              <span>Appearance</span>
            </button>
          </nav>
        )}

        {!isLiveInterface && (
          <div className="owner-live-studio__action-bar">
            <p
              className="owner-live-studio__action-note"
              id={`${panelGroupId}-go-live-status`}
              role="status"
            >
              {startStatus}
            </p>
            <Button
              aria-busy={isUpdatingSession}
              aria-describedby={`${panelGroupId}-go-live-status`}
              className="owner-live-studio__go-live"
              disabled={!canGoLive}
              onClick={() => void onSessionAction("start", skinBeauty)}
              type="button"
            >
              <span>GO LIVE</span>
            </Button>
          </div>
        )}
      </main>
      {isEndConfirmationOpen && (
        <div
          className="owner-live-studio__confirmation-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isUpdatingSession) {
              setIsEndConfirmationOpen(false);
              closeButtonRef.current?.focus();
            }
          }}
        >
          <section
            aria-labelledby={`${panelGroupId}-end-title`}
            aria-modal="true"
            aria-busy={isUpdatingSession}
            className="owner-live-studio__confirmation"
            role="dialog"
          >
            <h2 id={`${panelGroupId}-end-title`}>
              Are you sure you want to end the live?
            </h2>
            <p>
              Your Premium Collections live session will end and viewers will no
              longer be able to watch it here. Native publishing will stop and
              the app will request that the associated YouTube broadcast end.
              If YouTube does not confirm, end it in YouTube Studio.
            </p>
            {sessionActionError && (
              <p className="owner-live-studio__confirmation-error" role="alert">
                {sessionActionError}
              </p>
            )}
            <div className="owner-live-studio__confirmation-actions">
              <Button
                disabled={isUpdatingSession}
                onClick={() => {
                  setIsEndConfirmationOpen(false);
                  closeButtonRef.current?.focus();
                }}
                autoFocus
                type="button"
                variant="secondary"
              >
                No, Keep Live
              </Button>
              <Button
                aria-busy={isUpdatingSession}
                className="owner-live-studio__confirm-end"
                disabled={
                  isUpdatingSession || sessionLoading || Boolean(sessionError)
                }
                onClick={async () => {
                  if (isUpdatingSession || sessionLoading || sessionError) {
                    return;
                  }
                  if (await onSessionAction("end")) {
                    setIsEndConfirmationOpen(false);
                    closeButtonRef.current?.focus();
                  }
                }}
                type="button"
              >
                {isUpdatingSession ? "Ending live…" : "Yes, End Live"}
              </Button>
            </div>
          </section>
        </div>
      )}
      {activePanel && (
        <LiveControlDrawer
          focusMode={
            activePanel === "appearance" &&
            focusedAppearanceControl !== null
          }
          id={activePanelId}
          isOpen
          onClose={closeActivePanel}
          panelClassName={
            activePanel === "appearance"
              ? "owner-live-studio__appearance-drawer"
              : undefined
          }
          title={
            activePanel === "appearance"
              ? "Stream Appearance"
              : "Viewer moderation"
          }
        >
          {activePanel === "appearance" && (
            <StreamAppearancePanel
              appearance={studioAppearance}
              appliesToNativeOutput={nativeAndroidPublisherAvailable}
              skinBeauty={skinBeauty}
              skinBeautyStatus={skinBeautyStatus.message}
              skinBeautyError={skinBeautyError}
              onSkinBeautyChange={updateSkinBeauty}
              className="owner-live-studio__appearance-panel"
              compact
              editable
              focusedControl={focusedAppearanceControl}
              isBusy={appearanceSaving}
              error={appearanceError}
              onAdjustmentEnd={endAppearanceAdjustment}
              onAdjustmentStart={startAppearanceAdjustment}
              onPreviewChange={updateAppearancePreview}
              onSave={saveAppearance}
              onDiscard={discardAppearance}
              onResetPreview={resetAppearancePreview}
            />
          )}
          {activePanel === "moderation" && (
            <LiveViewerModerationWorkspace
              viewers={operations.snapshot?.viewers ?? []}
              viewerCount={displayedViewerCount}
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
        </LiveControlDrawer>
      )}
    </div>
  );
}

function isReactionEmoji(value: string): value is ReactionEmoji {
  return REACTION_OPTIONS.some((reaction) => reaction.emoji === value);
}

