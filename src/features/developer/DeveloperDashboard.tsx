import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  BellRing,
  Check,
  CircleHelp,
  History,
  Home,
  Link2,
  LogOut,
  Megaphone,
  Pin,
  Radio,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  Users,
  Wrench,
} from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import {
  NavigationBackButton,
  RoleAwareNavigation,
} from "../../components/RoleAwareNavigation";
import { setPwaUpdateDeferred } from "../pwa/registerServiceWorker";
import { useVisualViewport } from "../../hooks/useVisualViewport";
import { useSharedYouTubeConnection as useSharedConnection } from "../live/useSharedYouTubeConnection";
import { useSharedLiveSession } from "../live/useSharedLiveSession";
import {
  canReportLivePlaybackReadiness,
  getSessionStartBlockedReason,
  isVerifiedLiveConnection,
} from "../live/sharedYouTubeConnectionContext";
import { getDeveloperSessionToken } from "./devAdminAuth";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";
import { DeveloperLiveMonitor } from "./DeveloperLiveMonitor";
import { DatabaseControlCentreWorkspace } from "./DatabaseControlCentreWorkspace";
import { useSharedLiveOperations } from "../live/useSharedLiveOperations";
import {
  LivePowerControl,
  type LiveSessionAction,
} from "../live/LiveRoomToolbarActions";
import { YouTubeLivePlayer } from "../live/YouTubeLivePlayer";
import type { YouTubePlayer } from "../live/youtubeIframeApi";
import {
  INITIAL_YOUTUBE_PLAYBACK,
  type YouTubePlaybackState,
} from "../live/youtubePlayback";
import { reportYouTubePlayerReadiness } from "../live/youtubePlayerReadiness";
import {
  developerNavigation,
  type DeveloperSection,
} from "./developerSections";

type DeveloperLiveWorkspace =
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
type DeveloperLiveToolPanel = "overlays" | "moderation";

export function DeveloperDashboard({
  onLogout,
  onNavigate,
  onBack,
  section,
  sessionExpiresAt,
}: {
  onLogout: () => void;
  onNavigate: (path: string) => void;
  onBack: () => void;
  section: DeveloperSection;
  sessionExpiresAt: number;
}) {
  useVisualViewport();
  const [liveWorkspace, setLiveWorkspace] =
    useState<DeveloperLiveWorkspace>("studio");
  const [liveToolPanel, setLiveToolPanel] =
    useState<DeveloperLiveToolPanel | null>(null);
  const activeSection = developerNavigation.find((item) => item.id === section);
  const sectionDescription: Record<DeveloperSection, string> = {
    overview: "A live snapshot of shared broadcast and app-session operations.",
    "live-operations":
      "Preview the live room and comments together, then manage its connection, session, announcements, and overlays.",
    "customers-claims":
      "Review customer participation, moderate comments, and track W claims against live sessions.",
    "app-health":
      "Run read-only checks for backend, database, realtime transport, video, and push status.",
    "app-management":
      "Manage database retention and cleanup, review backend health, and administer guarded technical settings.",
  };

  function openLiveWorkspace(workspace: DeveloperLiveWorkspace) {
    if (workspace === "overlays" || workspace === "moderation") {
      setLiveWorkspace("studio");
      setLiveToolPanel((current) =>
        current === workspace ? null : workspace,
      );
    } else {
      setLiveWorkspace(workspace);
      setLiveToolPanel(null);
    }
    if (section !== "live-operations") {
      onNavigate("/developer/dashboard/live-operations");
    }
  }

  function handleDashboardBack() {
    if (section === "live-operations" && liveToolPanel) {
      setLiveToolPanel(null);
      return;
    }
    if (section === "live-operations" && liveWorkspace !== "studio") {
      setLiveWorkspace("studio");
      return;
    }
    onBack();
  }

  return (
    <div className="min-h-[100svh] bg-canvas text-primary">
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex min-h-[4.5rem] max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8">
          <div className="flex items-center gap-3">
            <NavigationBackButton
              backLabel="Back to the previous page"
              onBack={handleDashboardBack}
            />
            <Activity aria-hidden="true" className="text-success" size={21} />
            <div>
              <p className="font-heading text-sm font-bold tracking-tight">
                Premium Collections
              </p>
              <p className="text-xs text-muted">Developer Control Centre</p>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-4">
            <span className="hidden items-center gap-2 rounded-full bg-soft-grey/60 px-3 py-2 text-xs font-medium text-secondary sm:inline-flex">
              <ShieldCheck aria-hidden="true" className="text-success" size={15} />
              Developer session
            </span>
            <Button onClick={onLogout} variant="subtle">
              <LogOut aria-hidden="true" size={16} />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
            <RoleAwareNavigation
              items={[
                ...developerNavigation.map(({ icon, id, label }) => ({
                  icon,
                  isActive: section === id,
                  label,
                  onSelect: () => {
                    if (id === "live-operations") {
                      setLiveWorkspace("studio");
                    }
                    onNavigate(`/developer/dashboard/${id}`);
                  },
                })),
                {
                  label: "Live room and comments",
                  icon: Radio,
                  isActive:
                    section === "live-operations" && liveWorkspace === "studio",
                  onSelect: () => openLiveWorkspace("studio"),
                },
                {
                  label: "Pin live text",
                  icon: Pin,
                  isActive:
                    section === "live-operations" &&
                    liveToolPanel === "overlays",
                  onSelect: () => openLiveWorkspace("overlays"),
                },
                {
                  label: "Viewer moderation",
                  icon: ShieldAlert,
                  isActive:
                    section === "live-operations" &&
                    liveToolPanel === "moderation",
                  onSelect: () => openLiveWorkspace("moderation"),
                },
                {
                  label: "Stream Appearance",
                  icon: SlidersHorizontal,
                  isActive:
                    section === "live-operations" &&
                    liveWorkspace === "appearance",
                  onSelect: () => openLiveWorkspace("appearance"),
                },
                {
                  label: "Connection and session controls",
                  icon: SlidersHorizontal,
                  isActive:
                    section === "live-operations" && liveWorkspace === "controls",
                  onSelect: () => openLiveWorkspace("controls"),
                },
                {
                  label: "Announcements and business info",
                  icon: Megaphone,
                  isActive:
                    section === "live-operations" &&
                    liveWorkspace === "announcements",
                  onSelect: () => openLiveWorkspace("announcements"),
                },
                {
                  label: "W claims",
                  icon: Tag,
                  isActive:
                    section === "live-operations" && liveWorkspace === "claims",
                  onSelect: () => openLiveWorkspace("claims"),
                },
                {
                  label: "Customer activity",
                  icon: Users,
                  isActive:
                    section === "live-operations" && liveWorkspace === "activity",
                  onSelect: () => openLiveWorkspace("activity"),
                },
                {
                  label: "Session history",
                  icon: History,
                  isActive:
                    section === "live-operations" && liveWorkspace === "history",
                  onSelect: () => openLiveWorkspace("history"),
                },
                {
                  label: "YouTube connection and recheck",
                  icon: Link2,
                  onSelect: () => onNavigate("/live/connect?role=developer"),
                },
                {
                  label: "Customer experience",
                  icon: Home,
                  onSelect: () => onNavigate("/"),
                },
              ]}
              menuLabel="Open Developer sections"
            />
          </div>
        </div>
      </header>

      <div
        className={
          section === "live-operations"
            ? "developer-live-operations-shell h-[calc(100svh-4.5rem)] p-0"
            : "mx-auto max-w-[1440px] px-4 py-5 sm:px-8 sm:py-8"
        }
      >
        <main
          className={
            section === "live-operations" ? "h-full min-h-0" : "min-w-0"
          }
        >
          {section !== "live-operations" && (
            <div className="mb-5">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                Developer workspace
              </p>
              <h1 className="mt-1 font-heading text-2xl font-semibold tracking-tight">
                {activeSection?.label ?? "Overview"}
              </h1>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-secondary">
                {sectionDescription[section]}
              </p>
            </div>
          )}
          {section === "overview" && (
            <OverviewWorkspace onNavigate={onNavigate} />
          )}
          {section === "live-operations" && (
            <DeveloperLiveMonitor
              key={liveWorkspace}
              controlsWorkspace={
                <LiveOperationsWorkspace onNavigate={onNavigate} />
              }
              initialWorkspace={liveWorkspace}
              onNavigate={onNavigate}
              onWorkspaceChange={setLiveWorkspace}
              activeToolPanel={liveToolPanel}
              onToolPanelChange={setLiveToolPanel}
              workspaces={["overlays", "moderation"]}
            />
          )}
          {section === "customers-claims" && (
            <CustomersClaimsWorkspace onNavigate={onNavigate} />
          )}
          {section === "app-health" && <DeveloperHealthWorkspace />}
          {section === "app-management" && (
            <AppManagementWorkspace
              sessionExpiresAt={sessionExpiresAt}
              onNavigate={onNavigate}
            />
          )}
        </main>
      </div>
    </div>
  );
}

function OverviewWorkspace({
  onNavigate,
}: {
  onNavigate: (path: string) => void;
}) {
  const { connection, error, isLoading } = useSharedConnection();
  const session = useSharedLiveSession();
  const operations = useSharedLiveOperations({
    token: getDeveloperSessionToken(),
  });
  const healthState = useDeveloperHealth();
  const isVerified = Boolean(
    isVerifiedLiveConnection(connection, session.session),
  );
  const recentActivity = getRecentCustomerActivity(operations.snapshot);
  const customerComments =
    operations.snapshot?.messages.filter(
      (message) => message.actorRole === "customer" && !message.removedAt,
    ) ?? [];
  const claimCount = operations.snapshot?.claims.length;
  const backendValue = healthState.isLoading
    ? "Checking"
    : healthState.error
      ? "Unavailable"
      : healthState.health?.backend.status ?? "Unavailable";
  const databaseValue = healthState.isLoading
    ? "Checking"
    : healthState.error
      ? "Unavailable"
      : healthState.health?.database.status ?? "Unavailable";
  const realtimeValue = healthState.isLoading
    ? "Checking"
    : healthState.error
      ? "Unavailable"
      : healthState.health
        ? `${healthState.health.realtime.status} · ${healthState.health.realtime.activeStreams} streams`
        : "Unavailable";

  return (
    <div className="grid gap-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-heading text-base font-semibold">
              Shared live operations
            </h2>
            <p className="mt-1 text-sm leading-6 text-secondary">
              Owner, Developer, and customer experiences read the same video
              connection and Premium Collections session state.
            </p>
          </div>
          <ConnectionBadge
            connection={connection}
            error={error}
            isLoading={isLoading}
          />
        </div>
        {!isLoading && !error && connection && (
          <p className="mt-4 text-sm text-secondary">
            Video ID <span className="break-all font-medium text-primary">{connection.videoId}</span>
            {" · "}updated by {connection.updatedBy.replace("-", " ")}{" "}
            {formatDate(connection.updatedAt)}
          </p>
        )}
        <Button
          className="mt-5"
          onClick={() => onNavigate("/developer/dashboard/live-operations")}
        >
          Open Live Operations
          <ArrowRight aria-hidden="true" size={16} />
        </Button>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <OverviewStatusCard
          label="YouTube connection"
          level={
            isLoading
              ? "degraded"
              : error
                ? "critical"
                : isVerified
                  ? "healthy"
                  : "degraded"
          }
          value={
            isLoading
              ? "Checking"
              : error
                ? "Unavailable"
                : isVerified
                  ? "Verified active"
                  : connection
                    ? connection.status === "ended"
                      ? "Saved · ended"
                      : "Saved · unverified"
                    : "Not connected"
          }
          detail={
            isVerified
              ? "Verified connection; video availability can still depend on YouTube and the viewer's browser."
              : "A saved URL alone does not confirm an active broadcast."
          }
        />
        <OverviewStatusCard
          label="Premium Collections app session"
          level={
            session.isLoading
              ? "degraded"
              : session.error || !session.session
                ? "critical"
                : session.session.status === "live"
                  ? "healthy"
                  : "degraded"
          }
          value={
            session.isLoading
              ? "Checking"
              : session.error
                ? "Unavailable"
                : session.session
                  ? session.session.status === "live"
                    ? "Active"
                    : "Offline"
                  : "Unavailable"
          }
          detail={
            session.error ??
            (session.session?.updatedAt
              ? `Updated ${formatDate(session.session.updatedAt)}`
              : "This session is managed separately from the YouTube broadcast.")
          }
        />
        <OverviewStatusCard
          label="Backend"
          level={
            healthState.isLoading
              ? "degraded"
              : healthState.error
                ? "critical"
                : getHealthIndicatorLevel(backendValue)
          }
          value={backendValue}
          detail={healthState.error ?? "Read-only system health check."}
        />
        <OverviewStatusCard
          label="Database"
          level={
            healthState.isLoading
              ? "degraded"
              : healthState.error
                ? "critical"
                : getHealthIndicatorLevel(databaseValue)
          }
          value={databaseValue}
          detail={
            healthState.error ??
            (healthState.health
              ? `Persistence: ${healthState.health.database.persistenceMode}.`
              : "Database status is unavailable.")
          }
        />
        <OverviewStatusCard
          label="Realtime transport"
          level={
            healthState.isLoading
              ? "degraded"
              : healthState.error
                ? "critical"
                : getHealthIndicatorLevel(
                    healthState.health?.realtime.status ?? realtimeValue,
                  )
          }
          value={realtimeValue}
          detail="SSE and polling status from the backend; not a verified cross-instance stream."
        />
        <OverviewStatusCard
          label="Customer comments loaded"
          level={
            operations.isLoading
              ? "degraded"
              : operations.error
                ? "critical"
                : "healthy"
          }
          value={
            operations.isLoading
              ? "Loading"
              : operations.error
                ? "Unavailable"
                : customerComments.length.toLocaleString()
          }
          detail={
            operations.error ??
            "Customer-authored comments currently returned by the shared operations API."
          }
        />
        <OverviewStatusCard
          label="W claims"
          level={
            operations.isLoading
              ? "degraded"
              : operations.error
                ? "critical"
                : "healthy"
          }
          value={
            operations.isLoading
              ? "Loading"
              : operations.error
                ? "Unavailable"
                : (claimCount ?? 0).toLocaleString()
          }
          detail={
            operations.error ??
            "Claims available from shared live-room operations."
          }
        />
      </div>

      <Card>
        <h2 className="font-heading text-base font-semibold">Recent customer activity</h2>
        <p className="mt-1 text-sm leading-6 text-secondary">
          Latest customer comments and W claims from the shared operations data.
        </p>
        {operations.error && (
          <p className="mt-3 text-sm text-error" role="alert">{operations.error}</p>
        )}
        {operations.isLoading && !operations.snapshot ? (
          <p className="mt-4 text-sm text-secondary">Loading customer activity…</p>
        ) : recentActivity.length === 0 ? (
          <p className="mt-4 text-sm text-secondary">No customer activity is available for this session.</p>
        ) : (
          <ul className="mt-4 grid gap-3">
            {recentActivity.map((item) => (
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
              </li>
            ))}
          </ul>
        )}
        <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-4">
          <Button
            onClick={() => onNavigate("/developer/dashboard/app-health")}
            variant="secondary"
          >
            App Health
            <ArrowRight aria-hidden="true" size={16} />
          </Button>
          <Button
            onClick={() => onNavigate("/developer/dashboard/app-management")}
            variant="secondary"
          >
            App Management
            <ArrowRight aria-hidden="true" size={16} />
          </Button>
        </div>
      </Card>
      <p className="text-xs leading-5 text-muted">
        A connected video URL does not start or verify the YouTube broadcast.
      </p>
    </div>
  );
}

function getRecentCustomerActivity(
  snapshot: NonNullable<ReturnType<typeof useSharedLiveOperations>["snapshot"]> | null,
) {
  if (!snapshot) {
    return [];
  }
  return [
    ...snapshot.messages
      .filter((message) => message.actorRole === "customer" && !message.removedAt)
      .map((message) => ({
        id: message.id,
        tiktokName: message.authorName,
        kind: "Comment",
        detail: message.message,
        createdAt: message.createdAt,
      })),
    ...snapshot.claims.map((claim) => ({
      id: claim.id,
      tiktokName: claim.tiktokName,
      kind: "W claim",
      detail: `${claim.status}${claim.garmentLabel ? ` · ${claim.garmentLabel}` : ""}`,
      createdAt: claim.updatedAt || claim.createdAt,
    })),
  ]
    .sort((left, right) => dateValue(right.createdAt) - dateValue(left.createdAt))
    .slice(0, 5);
}

function dateValue(value: string) {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function OverviewStatusCard({
  label,
  value,
  detail,
  level,
}: {
  label: string;
  value: string;
  detail: string;
  level: HealthIndicatorLevel;
}) {
  return (
    <Card padding="compact">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p
        className={`mt-2 flex items-center gap-2 font-heading text-lg font-semibold ${
          level === "critical"
            ? "text-error"
            : level === "degraded"
              ? "text-warning"
              : "text-primary"
        }`}
      >
        <HealthIndicator level={level} />
        <span>{value}</span>
      </p>
      <p className="mt-2 text-xs leading-5 text-secondary">{detail}</p>
    </Card>
  );
}

type HealthIndicatorLevel = "healthy" | "degraded" | "critical";

function HealthIndicator({ level }: { level: HealthIndicatorLevel }) {
  return (
    <span
      aria-hidden="true"
      className={`health-indicator health-indicator--${level}`}
    />
  );
}

function getHealthIndicatorLevel(
  value: string,
  label?: string,
): HealthIndicatorLevel {
  const normalized = value.trim().toLowerCase().replace(/[-_]/g, " ");
  if (
    /\b(unavailable|misconfigured|failed|failure|error|invalid|incomplete)\b/.test(
      normalized,
    )
  ) {
    return "critical";
  }
  if (
    label?.toLowerCase().includes("last successful") &&
    !/\b(none recorded|not recorded|unknown)\b/.test(normalized)
  ) {
    return "healthy";
  }
  if (
    /\b(offline|not configured|not verified|unverified|not live|not connected|not tested|none recorded|unknown|polling|local|url connected)\b/.test(
      normalized,
    )
  ) {
    return "degraded";
  }
  if (
    /\b(healthy|connected|operational|reachable|active|available|playing|live|successful|executed)\b/.test(
      normalized,
    ) ||
    /^\d+(?:\.\d+)?$/.test(normalized)
  ) {
    return "healthy";
  }
  return "degraded";
}

function CustomersClaimsWorkspace({
  onNavigate,
}: {
  onNavigate: (path: string) => void;
}) {
  return (
    <div className="grid gap-4">
      <Card>
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-soft-grey/70 text-secondary">
            <ShieldAlert aria-hidden="true" size={18} />
          </span>
          <div>
            <h2 className="font-heading text-base font-semibold">
              Customer records and account controls
            </h2>
            <p className="mt-2 text-sm leading-6 text-secondary">
              Review only customer activity, comments, and W claims returned by
              the existing shared live-room APIs. TikTok names are display
              identities, not verified accounts. The backend does not provide
              a customer directory or account suspension controls.
            </p>
          </div>
        </div>
      </Card>
      <DeveloperLiveMonitor
        initialWorkspace="claims"
        onNavigate={onNavigate}
        workspaces={["claims", "comments", "activity"]}
      />
    </div>
  );
}

function AppManagementWorkspace({
  onNavigate,
  sessionExpiresAt,
}: {
  onNavigate: (path: string) => void;
  sessionExpiresAt: number;
}) {
  return (
    <div className="grid gap-4">
      <YouTubeAccountWorkspace />
      <DatabaseControlCentreWorkspace />
      <DeveloperAccessWorkspace sessionExpiresAt={sessionExpiresAt} />
      <Card>
        <h2 className="font-heading text-base font-semibold">
          Business-owner account management
        </h2>
        <p className="mt-2 text-sm leading-6 text-secondary">
          Business-owner credentials are verified by the backend from protected
          server configuration. There is no authorized in-app API to create,
          reset, disable, or edit that account, so those actions are not
          presented here.
        </p>
        <p className="mt-2 text-sm leading-6 text-secondary">
          Shared business contact and payment information remains available in
          Live Operations. No customer data or credentials are exposed here.
        </p>
        <Button
          className="mt-4"
          onClick={() => onNavigate("/developer/dashboard/live-operations")}
          variant="secondary"
        >
          Open Live Operations
          <ArrowRight aria-hidden="true" size={16} />
        </Button>
      </Card>
      <DeveloperLiveMonitor
        initialWorkspace="history"
        onNavigate={onNavigate}
        showNavigation={false}
      />
      <AppUpdatesWorkspace />
      <PushBroadcastWorkspace />
    </div>
  );
}

function YouTubeAccountWorkspace() {
  const [status, setStatus] = useState<{
    configured: boolean;
    authorized: boolean;
    authorizationPresent: boolean;
    connected: boolean;
    connectionStatus: string;
    errorCode?: string | null;
    storageMode?: string;
    deploymentCommit?: string | null;
    redirectDiagnostics?: {
      publicOriginConfigured: boolean;
      redirectUriConfigured: boolean;
      originMatches: boolean;
      callbackPathMatches: boolean;
      productionConfigurationValid: boolean;
      configurationValid: boolean;
      failedConditions: string[];
      productionFailedConditions: string[];
    };
    connectedAt?: string | null;
    channel?: YouTubeChannelIdentity | null;
    availableChannels?: YouTubeChannelIdentity[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [callbackNotice, setCallbackNotice] = useState<string | null>(() => {
    const result = new URLSearchParams(window.location.search).get("youtube_oauth");
    return result
      ? youtubeOAuthCallbackMessages[result] ??
          "YouTube authorization returned an unexpected result. Review the connection status and try again."
      : null;
  });
  const [isBusy, setIsBusy] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("youtube_oauth")) {
      return;
    }
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.hash}`,
    );
  }, []);

  const refresh = useCallback(async () => {
    const token = getDeveloperSessionToken();
    if (!token) {
      setStatus(null);
      setError("Sign in to the Developer dashboard to manage YouTube.");
      return;
    }
    setStatus(null);
    setError(null);
    setIsRefreshing(true);
    try {
      const response = await fetch("/api/youtube/oauth/status", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "YouTube connection status is unavailable.");
      }
      setStatus(payload);
      setError(null);
    } catch (requestError) {
      setError(
        normalizeUserFacingError(
          requestError,
          "YouTube connection status is unavailable.",
        ),
      );
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refresh();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  async function authorize() {
    const token = getDeveloperSessionToken();
    if (!token) {
      setError("Sign in to the Developer dashboard to manage YouTube.");
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/youtube/oauth/authorize", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await response.json();
      if (!response.ok || typeof payload.authorizationUrl !== "string") {
        throw new Error(payload.error ?? "YouTube authorization could not start.");
      }
      window.location.assign(payload.authorizationUrl);
    } catch (requestError) {
      setError(
        normalizeUserFacingError(
          requestError,
          "YouTube authorization could not start.",
        ),
      );
      setIsBusy(false);
    }
  }

  async function disconnect() {
    const token = getDeveloperSessionToken();
    if (!token) {
      setError("Sign in to the Developer dashboard to manage YouTube.");
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/youtube/oauth/disconnect", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "YouTube could not be disconnected.");
      }
      await refresh();
      setCallbackNotice(
        payload.revocationConfirmed === false
          ? "The Premium Collections connection was removed, but Google did not confirm token revocation. Review connected apps in your Google Account if you want to revoke access there too."
          : null,
      );
    } catch (requestError) {
      setError(
        normalizeUserFacingError(
          requestError,
          "YouTube could not be disconnected.",
        ),
      );
    } finally {
      setIsBusy(false);
    }
  }

  async function selectChannel(channelId: string) {
    const token = getDeveloperSessionToken();
    if (!token) {
      setError("Sign in to the Developer dashboard to manage YouTube.");
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/youtube/oauth/channel", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ channelId }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "The YouTube channel could not be selected.");
      }
      setStatus(payload);
    } catch (requestError) {
      setError(
        normalizeUserFacingError(
          requestError,
          "The YouTube channel could not be selected.",
        ),
      );
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading text-base font-semibold">
            YouTube publishing account
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-secondary">
            Connect the designated YouTube channel once here. Credentials stay
            on the server; the Business Owner can publish but cannot change
            this account connection.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={isBusy || isRefreshing}
            onClick={() => void refresh()}
            type="button"
            variant="subtle"
          >
            {isRefreshing ? "Checking…" : "Refresh status"}
          </Button>
          <Button
            disabled={isBusy || isRefreshing}
            onClick={() => void authorize()}
            type="button"
            variant={status?.authorized ? "secondary" : "primary"}
          >
            {isBusy
              ? "Working…"
              : status?.authorizationPresent
                ? "Reconnect YouTube Channel"
                : "Connect YouTube Channel"}
          </Button>
        </div>
      </div>
      {status?.deploymentCommit && (
        <p className="mt-3 text-xs text-muted">
          Backend revision:{" "}
          <code className="break-all">{status.deploymentCommit}</code>
        </p>
      )}
      {status?.connectionStatus === "connected" && status.channel && (
        <p className="mt-4 text-sm font-medium text-primary" role="status">
          Connected · connection health is healthy
        </p>
      )}
      {status?.channel && status.connectionStatus === "connected" && (
        <dl className="mt-4 grid gap-2 rounded-control bg-soft-grey/60 p-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted">Connected channel</dt>
            <dd className="mt-1 font-medium text-primary">
              {status.channel.title}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Channel ID</dt>
            <dd className="break-all font-mono text-xs text-secondary">
              {status.channel.id}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted">Connected since</dt>
            <dd className="font-medium text-primary">
              {status.connectedAt
                ? new Date(status.connectedAt).toLocaleString()
                : "Verified"}
            </dd>
          </div>
        </dl>
      )}
      {status?.connectionStatus === "not_connected" && (
        <p className="mt-3 text-sm text-secondary" role="status">
          YouTube not connected. This is a one-time developer setup; the
          Business Owner will not be asked to sign in to Google.
        </p>
      )}
      {status?.connectionStatus === "channel_selection_required" && (
        <p className="mt-3 text-sm text-secondary" role="status">
          This Google account has multiple eligible YouTube channels. Choose
          the designated channel explicitly before the Owner can publish.
        </p>
      )}
      {status?.connectionStatus === "channel_selection_required" &&
        status.availableChannels?.map((channel) => (
          <div
            className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-control bg-soft-grey/60 p-3"
            key={channel.id}
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-primary">
                {channel.title}
              </p>
              <p className="break-all font-mono text-xs text-secondary">
                {channel.id}
              </p>
            </div>
            <Button
              disabled={isBusy}
              onClick={() => void selectChannel(channel.id)}
              type="button"
              variant="secondary"
            >
              Select channel
            </Button>
          </div>
        ))}
      {status?.errorCode && (
        <p className="mt-3 text-sm text-error" role="alert">
          {youtubeOAuthStatusMessages[status.errorCode] ??
            "YouTube connection health could not be verified. Reconnect or review the backend configuration."}
        </p>
      )}
      {status?.redirectDiagnostics && (
        <details className="mt-3 rounded-control border border-line p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            Safe redirect configuration diagnostics
          </summary>
          <dl className="mt-3 grid gap-2 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Application origin configured</dt>
              <dd>{status.redirectDiagnostics.publicOriginConfigured ? "Yes" : "No"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Redirect URI configured</dt>
              <dd>{status.redirectDiagnostics.redirectUriConfigured ? "Yes" : "No"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Origin matches</dt>
              <dd>{status.redirectDiagnostics.originMatches ? "Yes" : "No"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Callback path matches</dt>
              <dd>{status.redirectDiagnostics.callbackPathMatches ? "Yes" : "No"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Production configuration valid</dt>
              <dd>{status.redirectDiagnostics.productionConfigurationValid ? "Yes" : "No"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Current environment valid</dt>
              <dd>{status.redirectDiagnostics.configurationValid ? "Yes" : "No"}</dd>
            </div>
          </dl>
          {status.redirectDiagnostics.failedConditions.length > 0 && (
            <p className="mt-3 break-words text-xs text-error">
              Current-environment failures:{" "}
              {status.redirectDiagnostics.failedConditions.join(", ")}
            </p>
          )}
          {status.redirectDiagnostics.productionFailedConditions.length > 0 && (
            <p className="mt-2 break-words text-xs text-error">
              Production failures:{" "}
              {status.redirectDiagnostics.productionFailedConditions.join(", ")}
            </p>
          )}
          <p className="mt-2 text-xs text-muted">
            This diagnostic reports configuration checks only; it never includes configured values.
          </p>
        </details>
      )}
      {status?.storageMode === "local-file" && status.connected && (
        <p className="mt-3 text-sm text-secondary" role="status">
          Development storage only: this local file is not durable hosting
          storage. Configure Supabase before relying on this connection in a
          deployed environment.
        </p>
      )}
      {status?.authorizationPresent && (
        <Button
          className="mt-3"
          disabled={isBusy}
          onClick={() => void disconnect()}
          type="button"
          variant="subtle"
        >
          Disconnect account
        </Button>
      )}
      {callbackNotice && (
        <p className="mt-3 text-sm text-secondary" role="status">
          {callbackNotice}
        </p>
      )}
      {error && (
        <p className="mt-3 text-sm text-error" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}

type YouTubeChannelIdentity = {
  id: string;
  title: string;
  customUrl: string | null;
};

const youtubeOAuthStatusMessages: Record<string, string> = {
  missing_google_oauth_configuration:
    "Backend OAuth setup is incomplete. Set APP_PUBLIC_ORIGIN, GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, and GOOGLE_OAUTH_REDIRECT_URI in backend/.env for local development or the hosting service environment. Register the exact redirect URI on the Google OAuth Web client; never use VITE_* variables.",
  invalid_google_oauth_redirect_uri:
    "GOOGLE_OAUTH_REDIRECT_URI must exactly match the application origin plus /api/youtube/oauth/callback, and that same URI must be registered on the Google OAuth Web client.",
  missing_encryption_key:
    "Set a dedicated YOUTUBE_OAUTH_ENCRYPTION_KEY of at least 32 characters in the server environment before connecting YouTube.",
  persistent_storage_unavailable:
    "Durable Supabase storage is required before YouTube can be connected in a hosted environment. Configure the server-side Supabase URL and service-role key.",
  supabase_persistence_failed:
    "Supabase could not read or persist the encrypted YouTube connection. Check backend service-role access and the existing OAuth persistence schema.",
  missing_refresh_token:
    "Google did not provide a refresh token. Reconnect and approve the requested permissions so access survives token expiry.",
  authorization_expired_or_revoked:
    "Google authorization has expired or been revoked. Reconnect the YouTube channel.",
  insufficient_youtube_permissions:
    "The grant lacks YouTube permissions for live broadcast management. Reconnect and approve the requested scope.",
  youtube_data_api_disabled:
    "YouTube Data API v3 is disabled or not available in the configured Google Cloud project.",
  youtube_quota_exceeded:
    "The YouTube Data API quota or rate limit was reached. Try again after the quota resets.",
  no_eligible_channel:
    "No eligible YouTube channel was returned for the authorized Google account.",
  selected_channel_unavailable:
    "The selected channel is no longer available to this Google account. Reconnect or select an available channel.",
  multiple_channels:
    "Select the designated channel explicitly before publishing.",
  youtube_service_error:
    "YouTube could not verify the connection. Review the Google Cloud API status and try again.",
  connection_check_failed:
    "The connection could not be verified. Check backend and provider availability.",
};

const youtubeOAuthCallbackMessages: Record<string, string> = {
  connected: "Google authorization completed and the YouTube channel was verified.",
  channel_selection_required:
    "Google authorization completed. Select the designated YouTube channel below.",
  cancelled:
    "Google authorization was denied or cancelled. Google uses the same access_denied response for both; YouTube remains disconnected.",
  invalid_state:
    "The OAuth state was invalid, expired, or already used. Start a new connection attempt.",
  google_authorization_denied:
    "Google denied authorization. YouTube remains disconnected.",
  missing_refresh_token:
    "Google did not issue a refresh token. Reconnect with consent enabled before relying on this connection.",
  no_eligible_channel:
    "Google authorization succeeded, but no eligible YouTube channel was found.",
  insufficient_youtube_permissions:
    "The grant did not include the YouTube permissions needed to manage broadcasts.",
  youtube_data_api_disabled:
    "YouTube Data API v3 is disabled in the configured Google Cloud project.",
  youtube_quota_exceeded:
    "YouTube API quota or rate limits prevented channel verification.",
  supabase_persistence_failed:
    "The channel could not be persisted in Supabase. Check backend storage configuration and the required migration.",
  authorization_failed:
    "YouTube authorization could not be completed. Review the OAuth configuration and try again.",
  active_broadcast:
    "The YouTube connection cannot be changed while a broadcast is active.",
};

function DeveloperAccessWorkspace({
  sessionExpiresAt,
}: {
  sessionExpiresAt: number;
}) {
  return (
    <Card>
      <div className="flex items-start gap-3">
        <ShieldCheck aria-hidden="true" className="mt-0.5 text-secondary" size={19} />
        <div>
          <h2 className="font-heading text-base font-semibold">Developer access</h2>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted">Signed in as</dt>
            <dd className="font-medium">Developer</dd>
            <dt className="text-muted">Authorization</dt>
            <dd className="font-medium">Backend-verified Developer session</dd>
            <dt className="text-muted">Session expires</dt>
            <dd className="font-medium">{formatDate(sessionExpiresAt)}</dd>
          </dl>
          <p className="mt-4 text-xs leading-5 text-muted">
            Developer credentials, password hashes, and permission editing are
            not available in this dashboard.
          </p>
        </div>
      </div>
      <div className="mt-5 flex items-center gap-2 border-t border-border pt-4 text-xs text-muted">
        <Wrench aria-hidden="true" size={15} />
        Privileged actions continue to require server-side authorization.
      </div>
    </Card>
  );
}

type DeveloperHealth = {
  checkedAt: string;
  backend: { status: string };
  database: {
    status: string;
    persistenceMode: string;
    customerIdentities: string;
    urlConfigured: boolean;
    serverCredentialConfigured: boolean;
    apiReachable: boolean;
    requiredTablesAvailable: boolean;
    requiredRpcsAvailable: boolean;
    requiredRpcsExecutable: boolean;
    rpcExecutionProbeScope: string[];
    requiredRpcsNotExecuted: string[];
    operationsStoreOperational: boolean;
    liveRoomStoreOperational: boolean;
    localDevelopmentStorageActive: boolean;
  };
  realtime: { status: string; activeStreams: number };
  youtube: { status: string; broadcastStatus: string };
  pwa: { status: string };
  push: {
    configured: boolean;
    storageConfigured: boolean;
    storageMode: string;
    deliveryLifecycle: string;
    deliverySummary: PushDeliverySummary | null;
  };
  applicationVersion: string | null;
  recentErrors: {
    method: string;
    path: string;
    errorName: string;
    occurredAt: string;
    supabaseError?: SupabaseErrorDiagnostics;
  }[];
};

type SupabaseErrorDiagnostics = {
  httpStatus: number;
  code: string | null;
  message: string | null;
  details: string | null;
  hint: string | null;
  bodyTooLarge: boolean;
  causeName: string | null;
};

type PushDeliverySummary = {
  pendingDeliveries: number;
  processingDeliveries: number;
  deliveredNotifications: number;
  failedDeliveries: number;
  retryableFailures: number;
  expiredSubscriptions: number;
  lastSuccessfulDelivery: string | null;
};

function useDeveloperHealth() {
  const [health, setHealth] = useState<DeveloperHealth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const requestInFlight = useRef(false);
  const hasLoaded = useRef(false);

  const refresh = useCallback(async () => {
    if (requestInFlight.current) {
      return;
    }
    requestInFlight.current = true;
    if (hasLoaded.current) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    const token = getDeveloperSessionToken();
    try {
      const response = await fetch("/api/dev-admin/system/health", {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const text = await response.text();
      if (!text.trim()) {
        throw new Error("The system-health endpoint returned an empty response.");
      }
      const payload = JSON.parse(text) as unknown;
      if (!response.ok) {
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : `System-health check failed (HTTP ${response.status}).`,
        );
      }
      if (!isDeveloperHealth(payload)) {
        throw new Error("The system-health endpoint returned invalid data.");
      }
      setHealth(payload);
      setError(null);
      hasLoaded.current = true;
    } catch (requestError) {
      setError(
        normalizeUserFacingError(
          requestError,
          "System health could not be read.",
        ),
      );
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
      requestInFlight.current = false;
    }
  }, []);

  useEffect(() => {
    const initialCheck = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    }, 30_000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("focus", refreshWhenVisible);
    return () => {
      window.clearTimeout(initialCheck);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("focus", refreshWhenVisible);
    };
  }, [refresh]);

  return { health, error, isLoading, isRefreshing, refresh };
}

function DeveloperHealthWorkspace() {
  const { health, error, isLoading, isRefreshing, refresh } =
    useDeveloperHealth();
  const healthLevel = error
    ? "critical"
    : !health
      ? isLoading
        ? "degraded"
        : "critical"
      : getOverallDeveloperHealthLevel(health);

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-heading text-base font-semibold">
            <HealthIndicator level={healthLevel} />
            Application health
          </h2>
          <p className="mt-1 text-sm leading-6 text-secondary">
            Read-only backend, database, realtime transport, push configuration,
            and integration checks refresh every 30 seconds while this page is visible.
          </p>
        </div>
        <Button disabled={isLoading || isRefreshing} onClick={() => void refresh()} variant="secondary">
          {isLoading || isRefreshing ? "Checking…" : "Run System Check"}
        </Button>
      </div>
      {error && <p className="mt-4 text-sm text-error" role="alert">{error}</p>}
      {health && (
        <>
          <div className="mt-5 grid gap-5">
            <section aria-label="Application status">
              <h3 className="mb-2 text-sm font-semibold">Application</h3>
              <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <HealthValue label="Backend" value={health.backend.status} />
                <HealthValue label="PWA" value={health.pwa.status} />
                <HealthValue label="Application version" value={health.applicationVersion ?? "not configured"} />
              </dl>
            </section>
            <section aria-label="Database and persistence">
              <h3 className="mb-2 text-sm font-semibold">Database & persistence</h3>
              <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <HealthValue label="Operational database" value={health.database.status} />
                <HealthValue label="Operations storage" value={health.database.persistenceMode} />
                <HealthValue label="Database API" value={health.database.apiReachable ? "reachable" : "unavailable"} />
                <HealthValue label="Required tables" value={health.database.requiredTablesAvailable ? "available" : "incomplete"} />
                <HealthValue label="Required RPC routes" value={health.database.requiredRpcsAvailable ? "advertised" : "incomplete"} />
                <HealthValue label="Read-only RPC probes" value={health.database.requiredRpcsExecutable ? "executed" : "incomplete"} />
                <HealthValue label="Operations store" value={health.database.operationsStoreOperational ? "operational" : "unavailable"} />
                <HealthValue label="Live-room store" value={health.database.liveRoomStoreOperational ? "operational" : "unavailable"} />
                <HealthValue label="Supabase URL" value={health.database.urlConfigured ? "configured" : "not configured"} />
                <HealthValue label="Server credential" value={health.database.serverCredentialConfigured ? "configured · private" : "not configured"} />
                <HealthValue label="Local development storage" value={health.database.localDevelopmentStorageActive ? "active" : "inactive"} />
                <HealthValue label="Customer identities" value={health.database.customerIdentities} />
              </dl>
            </section>
            <section aria-label="Realtime and video">
              <h3 className="mb-2 text-sm font-semibold">Realtime & video</h3>
              <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <HealthValue label="Realtime transport (process-local)" value={`${health.realtime.status} · ${health.realtime.activeStreams} streams`} />
                <HealthValue label="YouTube connection" value={health.youtube.status} />
                <HealthValue label="YouTube broadcast" value={health.youtube.broadcastStatus} />
              </dl>
              <p className="mt-2 text-xs leading-5 text-muted">
                Persisted polling is the fallback; cross-instance realtime has not been configured or verified.
              </p>
            </section>
            <section aria-label="Push notifications">
              <h3 className="mb-2 text-sm font-semibold">Push notifications</h3>
              <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <HealthValue label="Push configuration" value={health.push.configured ? "configured" : "not configured"} />
                <HealthValue label="Push end-to-end test" value="not yet tested" />
                <HealthValue label="Delivery lifecycle" value={health.push.deliveryLifecycle} />
                <HealthValue label="Push storage" value={health.push.storageMode} />
                <HealthValue
                  label="Pending deliveries"
                  value={
                    health.push.deliverySummary
                      ? health.push.deliverySummary.pendingDeliveries.toLocaleString()
                      : "unavailable"
                  }
                />
                <HealthValue
                  label="Last successful push"
                  value={
                    !health.push.deliverySummary
                      ? "unavailable"
                      : health.push.deliverySummary.lastSuccessfulDelivery
                        ? formatDate(health.push.deliverySummary.lastSuccessfulDelivery)
                        : "none recorded"
                  }
                />
              </dl>
            </section>
          </div>
          <div className="mt-5 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">Recent backend errors</h3>
            {health.recentErrors.length === 0 ? (
              <p className="mt-2 text-sm text-secondary">No recent request errors recorded.</p>
            ) : (
              <ul className="mt-2 grid gap-2">
                {health.recentErrors.slice(0, 5).map((item, index) => (
                  <li className="text-xs leading-5 text-secondary" key={`${item.occurredAt}:${index}`}>
                    {item.method} {item.path} · {item.errorName} · {formatDate(item.occurredAt)}
                    {item.supabaseError && (
                      <div className="mt-1 border-l border-border pl-2">
                        <p>
                          Supabase HTTP {item.supabaseError.httpStatus}
                          {item.supabaseError.code ? ` · ${item.supabaseError.code}` : ""}
                        </p>
                        {item.supabaseError.message && <p>{item.supabaseError.message}</p>}
                        {item.supabaseError.details && <p>{item.supabaseError.details}</p>}
                        {item.supabaseError.hint && <p>Hint: {item.supabaseError.hint}</p>}
                        {item.supabaseError.bodyTooLarge && (
                          <p>Supabase error response was too large to inspect.</p>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="mt-3 text-xs leading-5 text-muted">
            Push storage: {health.push.storageConfigured ? "configured" : "not configured"} ·
            checked {formatDate(health.checkedAt)}. Mutating RPCs are not
            executed by health probes. YouTube broadcast status is checked against
            the video provider API; this does not verify the video in every viewer&apos;s browser.
          </p>
        </>
      )}
    </Card>
  );
}

function HealthValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-control bg-soft-grey/60 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 flex items-center gap-2 break-words font-medium text-primary">
        <HealthIndicator level={getHealthIndicatorLevel(value, label)} />
        <span>{value}</span>
      </dd>
    </div>
  );
}

function getOverallDeveloperHealthLevel(
  health: DeveloperHealth,
): HealthIndicatorLevel {
  const levels = [
    getHealthIndicatorLevel(health.backend.status),
    getHealthIndicatorLevel(health.database.status),
    getHealthIndicatorLevel(health.realtime.status),
    getHealthIndicatorLevel(health.youtube.broadcastStatus),
    getHealthIndicatorLevel(health.pwa.status),
    getHealthIndicatorLevel(
      health.push.configured ? "configured" : "not configured",
    ),
  ];

  if (levels.includes("critical")) {
    return "critical";
  }
  return levels.includes("degraded") ? "degraded" : "healthy";
}

function LiveOperationsWorkspace({
  onNavigate,
}: {
  onNavigate: (path: string) => void;
}) {
  const { connection, error, isLoading, disconnect } = useSharedConnection();
  const liveSession = useSharedLiveSession();
  const [sessionActionError, setSessionActionError] = useState<string | null>(
    null,
  );
  const [sessionActionMessage, setSessionActionMessage] = useState<
    string | null
  >(null);
  const [isUpdatingSession, setIsUpdatingSession] = useState(false);
  const [playback, setPlayback] = useState<YouTubePlaybackState>(
    INITIAL_YOUTUBE_PLAYBACK,
  );
  const playerRef = useRef<YouTubePlayer | null>(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [playerMuted, setPlayerMuted] = useState(false);

  useEffect(() => {
    setPwaUpdateDeferred(
      "developer-live-operations",
      Boolean(connection || liveSession.session?.status === "live"),
    );
    return () => setPwaUpdateDeferred("developer-live-operations", false);
  }, [connection, liveSession.session?.status]);

  const isSessionVerified = Boolean(
    liveSession.session && !liveSession.isLoading && !liveSession.error,
  );
  const isSessionLive =
    isSessionVerified && liveSession.session?.status === "live";
  const hasSavedConnection = Boolean(
    !isLoading && !error && connection,
  );
  const sessionStartBlockedReason = hasSavedConnection
    ? getSessionStartBlockedReason(connection)
    : isLoading || error
      ? null
      : getSessionStartBlockedReason(null);
  const canStartSession =
    hasSavedConnection && sessionStartBlockedReason === null;

  function handlePlaybackStatusChange(
    state: YouTubePlaybackState,
    playerInstanceId: string,
    sequence: number,
    connectionGeneration?: number,
    readinessEpoch?: number,
  ) {
    setPlayback(state);
    void reportYouTubePlayerReadiness(
      getDeveloperSessionToken(),
      connection?.videoId ?? null,
      connectionGeneration ?? 1,
      readinessEpoch ?? 1,
      state,
      playerInstanceId,
      sequence,
    ).catch((error: unknown) =>
      setSessionActionError(
        normalizeUserFacingError(
          error,
          "The YouTube playback status could not be shared.",
        ),
      ),
    );
  }

  async function handleSessionAction(action: LiveSessionAction) {
    setSessionActionError(null);
    setSessionActionMessage(null);
    if (!isSessionVerified || !liveSession.session) {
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
        await liveSession.startSession(getDeveloperSessionToken());
      } else {
        await liveSession.endSession(
          getDeveloperSessionToken(),
          liveSession.session.sessionId,
        );
      }
      setSessionActionMessage(
        action === "start"
          ? "Premium Collections app session is now active."
          : "Premium Collections app session has ended. The YouTube broadcast was not stopped.",
      );
    } catch (requestError) {
      setSessionActionError(
        normalizeUserFacingError(
          requestError,
          "The Premium Collections session could not be updated.",
        ),
      );
    } finally {
      setIsUpdatingSession(false);
    }
  }

  return (
    <div className="grid gap-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-heading text-base font-semibold">
              Shared YouTube connection
            </h2>
            <p className="mt-1 text-sm leading-6 text-secondary">
              Manage the shared video used by the Business Owner dashboard and
              customer room. YouTube broadcast controls remain in YouTube.
            </p>
          </div>
          <ConnectionBadge
            connection={connection}
            error={error}
            isLoading={isLoading}
          />
        </div>

        <p className="mt-4 text-sm leading-5 text-secondary">
          Both admin roles share the saved YouTube video link. Broadcast status
          is only confirmed when official YouTube verification is available;
          this dashboard never starts or stops the broadcast.
        </p>
        <Button
          className="mt-4"
          onClick={() => onNavigate("/live/connect?role=developer")}
          variant="secondary"
        >
          {connection ? "Replace shared video" : "Connect a YouTube video"}
          <ArrowRight aria-hidden="true" size={16} />
        </Button>
        {connection && (
          <>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted">
                {connection.status === "ended"
                  ? "YouTube reported that the broadcast ended; current live status is unverified."
                  : "This saved link does not confirm that a broadcast is active."}
              </p>
              <Button
                disabled={
                  liveSession.isLoading ||
                  Boolean(liveSession.error) ||
                  liveSession.session?.status === "live"
                }
                onClick={() =>
                  void disconnect(getDeveloperSessionToken()).catch(
                    (disconnectError: unknown) =>
                      setSessionActionError(
                        normalizeUserFacingError(
                          disconnectError,
                          "The shared stream could not be disconnected.",
                        ),
                      ),
                  )
                }
                variant="secondary"
              >
                Disconnect stream
              </Button>
            </div>
            {liveSession.session?.status === "live" && (
              <p className="mt-2 text-xs leading-5 text-secondary">
                End the Premium Collections shopping session before disconnecting this stream.
              </p>
            )}
          </>
        )}
      </Card>

      <div className="grid gap-4">
        <div className="grid content-start gap-4">
          <Card padding="compact">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-heading text-sm font-semibold">
                Premium Collections session
              </h2>
              <Badge
                variant={
                  liveSession.error
                    ? "error"
                    : !isSessionVerified
                      ? "neutral"
                      : isSessionLive
                        ? "success"
                        : "neutral"
                }
              >
                {liveSession.isLoading
                  ? "Checking"
                  : !isSessionVerified
                    ? "Unavailable"
                    : isSessionLive
                      ? "APP SESSION ACTIVE"
                      : "OFFLINE"}
              </Badge>
            </div>
            <p className="mt-2 text-sm leading-5 text-secondary">
              {liveSession.isLoading
                ? "Checking shared app-session status."
                : liveSession.error ??
                  (!isSessionVerified
                    ? "The shared app-session status is unavailable."
                    : isSessionLive
                      ? `Started ${formatDate(liveSession.session?.startedAt ?? "")}. The YouTube broadcast is not stopped when this session ends.`
                      : "This shared status controls customer access to the live shopping room.")}
            </p>
            {isSessionVerified && liveSession.session?.updatedAt && (
              <p className="mt-2 text-xs text-muted">
                Updated by{" "}
                {liveSession.session?.updatedBy?.replace("-", " ") ??
                  "unknown"}{" "}
                {formatDate(liveSession.session?.updatedAt ?? "")}
              </p>
            )}
            {(sessionActionError || sessionActionMessage) && (
              <p
                className={`mt-3 text-xs leading-5 ${
                  sessionActionError ? "text-error" : "text-success"
                }`}
                role={sessionActionError ? "alert" : "status"}
              >
                {sessionActionError ?? sessionActionMessage}
              </p>
            )}
            {connection?.videoId && (
              <div className="relative mt-4 aspect-video overflow-hidden rounded-control bg-charcoal">
                <YouTubeLivePlayer
                  appearance={liveSession.session?.appearance}
                  className="absolute inset-0 size-full"
                  connectionGeneration={connection.connectionGeneration ?? 1}
                  isLiveBroadcast={canReportLivePlaybackReadiness(
                    connection,
                    liveSession.session,
                  )}
                  maintainReadinessLease
                  onPlayerReady={(player) => {
                    playerRef.current = player;
                    setPlayerReady(Boolean(player));
                    if (player) setPlayerMuted(player.isMuted());
                  }}
                  onStatusChange={handlePlaybackStatusChange}
                  readinessEpoch={
                    liveSession.session?.readinessEpoch ?? 1
                  }
                  title="Developer shared YouTube preview"
                  videoId={connection.videoId}
                />
              </div>
            )}
            <div className="mt-4">
              <LivePowerControl
                canStartSession={canStartSession}
                isBusy={isUpdatingSession}
                onSessionAction={handleSessionAction}
                onTogglePlayerMute={() => {
                  const player = playerRef.current;
                  if (!player) return;
                  if (player.isMuted()) player.unMute();
                  else player.mute();
                  setPlayerMuted(player.isMuted());
                }}
                previewPlaying={playback.status === "playing"}
                playerMuted={playerMuted}
                playerReady={playerReady}
                sessionPlaybackReady={
                  liveSession.session?.playbackReady === true
                }
                sessionPlaybackStatus={
                  liveSession.session?.playbackStatus ?? "unknown"
                }
                sessionError={liveSession.error}
                sessionLoading={liveSession.isLoading}
                sessionStatus={liveSession.session?.status ?? null}
              />
            </div>
          </Card>
          <Card padding="compact">
            <h2 className="font-heading text-sm font-semibold">
              Open an interface
            </h2>
            <div className="mt-3 grid gap-2">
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
                <ArrowRight aria-hidden="true" size={15} />
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

function AppUpdatesWorkspace() {
  return (
    <div className="grid gap-4">
      <PwaUpdateDiagnostics />
      <Card>
        <div className="flex items-start gap-3">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-success-surface text-success">
            <Check aria-hidden="true" size={18} />
          </span>
          <div>
            <h2 className="font-heading text-base font-semibold">
              Deployment and activation
            </h2>
            <p className="mt-1 text-sm leading-6 text-secondary">
              A code change becomes available to installed apps only after the
              hosting provider publishes a production build. Updates activate
              only at a safe transition point.
            </p>
          </div>
        </div>
      </Card>
      <Card padding="compact">
        <div className="flex items-start gap-3">
          <CircleHelp aria-hidden="true" className="mt-0.5 text-muted" size={17} />
          <p className="text-sm leading-6 text-secondary">
            A code push is not a deployment. Customers can receive an update
            only after the hosting provider completes and publishes a build.
          </p>
        </div>
      </Card>
    </div>
  );
}

function PwaUpdateDiagnostics() {
  const [registration, setRegistration] =
    useState<ServiceWorkerRegistration | null>(null);
  const [status, setStatus] = useState("Checking service-worker status…");
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);

  const checkForUpdate = useCallback(async () => {
    if (!registration) {
      return;
    }
    setIsChecking(true);
    try {
      await registration.update();
      const currentStatus = registration.waiting
        ? "An update is downloaded and will activate automatically after open sessions are safe."
        : registration.installing
          ? "An update is downloading."
          : "No new update is currently waiting.";
      setStatus(currentStatus);
      setLastChecked(new Date().toISOString());
    } catch {
      setStatus("The browser could not check for a service-worker update.");
    } finally {
      setIsChecking(false);
    }
  }, [registration]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!("serviceWorker" in navigator)) {
        setStatus("Service workers are not supported in this browser.");
        return;
      }
      void navigator.serviceWorker
        .getRegistration()
        .then((currentRegistration) => {
          if (!currentRegistration) {
            setStatus("No service-worker registration was found for this origin.");
            return;
          }
          setRegistration(currentRegistration);
          setStatus(
            currentRegistration.waiting
              ? "An update is downloaded and will activate automatically after open sessions are safe."
              : currentRegistration.installing
                ? "An update is downloading."
                : "Service worker is registered.",
          );
        })
        .catch(() => {
          setStatus("The browser could not read the service-worker registration.");
        });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading text-base font-semibold">PWA update monitor</h2>
          <p className="mt-1 text-sm leading-6 text-secondary">{status}</p>
          {lastChecked && (
            <p className="mt-2 text-xs text-muted">
              Last checked {formatDate(lastChecked)}
            </p>
          )}
        </div>
        <Button
          disabled={!registration || isChecking}
          onClick={() => void checkForUpdate()}
          variant="secondary"
        >
          {isChecking ? "Checking…" : "Check for update"}
        </Button>
      </div>
    </Card>
  );
}

function PushBroadcastWorkspace() {
  const [title, setTitle] = useState("Premium Collections");
  const [body, setBody] = useState("");
  const [destination, setDestination] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    sent: number;
    failed: number;
    removedExpired: number;
    subscribed: number;
  } | null>(null);
  const requestIdRef = useRef<{ fingerprint: string; id: string } | null>(null);

  async function sendBroadcast() {
    setError(null);
    setResult(null);
    setIsSending(true);
    try {
      const requestFingerprint = JSON.stringify({
        title: title.trim(),
        body: body.trim(),
        destination: destination.trim(),
      });
      if (requestIdRef.current?.fingerprint !== requestFingerprint) {
        requestIdRef.current = {
          fingerprint: requestFingerprint,
          id: window.crypto.randomUUID(),
        };
      }
      const requestId = requestIdRef.current.id;
      const token = getDeveloperSessionToken();
      const response = await fetch("/api/dev-admin/push/broadcast", {
        method: "POST",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          confirm: true,
          requestId,
          title: title.trim(),
          body: body.trim(),
          ...(destination.trim()
            ? { destination: destination.trim() }
            : {}),
        }),
      });
      const text = await response.text();
      if (!text.trim()) {
        throw new Error("Push broadcast returned an empty response.");
      }
      const payload = JSON.parse(text) as unknown;
      if (!response.ok) {
        const retryAfterSeconds =
          isRecord(payload) && typeof payload.retryAfterSeconds === "number"
            ? ` Try again in ${payload.retryAfterSeconds} seconds.`
            : "";
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? `${payload.error}${retryAfterSeconds}`
            : `Push broadcast failed (HTTP ${response.status}).`,
        );
      }
      if (
        !isRecord(payload) ||
        payload.broadcast !== true ||
        typeof payload.sent !== "number" ||
        typeof payload.failed !== "number" ||
        typeof payload.removedExpired !== "number" ||
        typeof payload.subscribed !== "number"
      ) {
        throw new Error("Push broadcast returned invalid delivery details.");
      }
      setResult({
        sent: payload.sent,
        failed: payload.failed,
        removedExpired: payload.removedExpired,
        subscribed: payload.subscribed,
      });
      requestIdRef.current = null;
      setConfirmed(false);
    } catch (requestError) {
      setError(
        normalizeUserFacingError(
          requestError,
          "Push notification broadcast failed.",
        ),
      );
    } finally {
      setIsSending(false);
    }
  }

  return (
    <Card>
      <h2 className="font-heading text-base font-semibold">
        Compose a push notification
      </h2>
      <p className="mt-1 text-sm leading-6 text-secondary">
        Write and preview your message, then send it to active devices whose
        users have allowed notifications. Installing the app alone does not
        grant push permission.
      </p>
      <div className="mt-5 grid min-w-0 gap-5 lg:grid-cols-2">
        <div className="grid min-w-0 content-start gap-4">
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            Notification title
            <input
              className="min-h-11 w-full min-w-0 rounded-control border border-border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
              maxLength={60}
              onChange={(event) => setTitle(event.target.value)}
              value={title}
            />
            <span className="text-right text-xs font-normal text-muted">
              {title.length}/60
            </span>
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            Message
            <textarea
              className="min-h-28 w-full min-w-0 resize-y rounded-control border border-border px-3 py-2 text-sm leading-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
              maxLength={180}
              onChange={(event) => setBody(event.target.value)}
              placeholder="Write a short update for your customers."
              value={body}
            />
            <span className="text-right text-xs font-normal text-muted">
              {body.length}/180
            </span>
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            Destination (optional)
            <input
              className="min-h-11 w-full min-w-0 rounded-control border border-border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
              maxLength={2048}
              onChange={(event) => setDestination(event.target.value)}
              placeholder="/live/VIDEO_ID"
              type="text"
              value={destination}
            />
            <span className="text-xs font-normal leading-5 text-muted">
              Opens this same-site app route when a customer taps the notification.
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm leading-5 text-secondary">
            <input
              checked={confirmed}
              className="mt-1 shrink-0"
              onChange={(event) => setConfirmed(event.target.checked)}
              type="checkbox"
            />
            Send this message to all active, opted-in notification devices.
          </label>
          <Button
            disabled={
              !confirmed ||
              isSending ||
              !title.trim() ||
              !body.trim()
            }
            onClick={() => void sendBroadcast()}
          >
            <BellRing aria-hidden="true" size={16} />
            {isSending ? "Sending…" : "Send notification"}
          </Button>
        </div>
        <div className="min-w-0 rounded-card border border-border bg-soft-grey/60 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Live preview · not sent
          </p>
          <div className="mt-3 flex min-w-0 items-start gap-3 rounded-control border border-border bg-white p-3 shadow-soft">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-charcoal text-white">
              <BellRing aria-hidden="true" size={18} />
            </span>
            <div className="min-w-0">
              <p className="break-words text-sm font-semibold text-primary">
                {title.trim() || "Premium Collections"}
              </p>
              <p className="mt-1 break-words text-sm leading-5 text-secondary">
                {body.trim() || "Your message will appear here."}
              </p>
              <p className="mt-2 text-[0.65rem] text-muted">
                Premium Collections · now
              </p>
              {destination.trim() && (
                <p className="mt-1 break-all text-[0.65rem] text-muted">
                  Opens {destination.trim()}
                </p>
              )}
            </div>
          </div>
          <p className="mt-3 text-xs leading-5 text-muted">
            Previewing does not send anything. Notifications can only reach
            users with permission and an active browser subscription.
          </p>
        </div>
      </div>
      {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
      {result && (
        <p className="mt-3 text-sm leading-6 text-secondary" role="status">
          {result.subscribed === 0
            ? "No active notification subscriptions were available, so no devices were notified."
            : `Push provider accepted ${result.sent} of ${result.subscribed} notifications.`}{" "}
          Failed {result.failed}; removed expired {result.removedExpired}.
        </p>
      )}
    </Card>
  );
}

function ConnectionBadge({
  connection,
  error,
  isLoading,
}: {
  connection: ReturnType<typeof useSharedConnection>["connection"];
  error: string | null;
  isLoading: boolean;
}) {
  if (error) {
    return <Badge variant="error">Backend unavailable</Badge>;
  }
  if (isLoading) {
    return <Badge variant="neutral">Checking</Badge>;
  }
  return connection ? (
    <Badge variant="neutral">
      {connection.status === "ended"
        ? "URL saved · ended"
        : "URL saved · unverified"}
    </Badge>
  ) : (
    <Badge variant="warning">No video connected</Badge>
  );
}

function formatDate(value: string | number) {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime())
    ? "Unavailable"
    : timestamp.toLocaleString();
}

function isDeveloperHealth(value: unknown): value is DeveloperHealth {
  return (
    isRecord(value) &&
    typeof value.checkedAt === "string" &&
    isRecord(value.backend) &&
    typeof value.backend.status === "string" &&
    isRecord(value.database) &&
    typeof value.database.status === "string" &&
    typeof value.database.persistenceMode === "string" &&
    typeof value.database.customerIdentities === "string" &&
    typeof value.database.urlConfigured === "boolean" &&
    typeof value.database.serverCredentialConfigured === "boolean" &&
    typeof value.database.apiReachable === "boolean" &&
    typeof value.database.requiredTablesAvailable === "boolean" &&
    typeof value.database.requiredRpcsAvailable === "boolean" &&
    typeof value.database.requiredRpcsExecutable === "boolean" &&
    Array.isArray(value.database.rpcExecutionProbeScope) &&
    value.database.rpcExecutionProbeScope.every((name) => typeof name === "string") &&
    Array.isArray(value.database.requiredRpcsNotExecuted) &&
    value.database.requiredRpcsNotExecuted.every((name) => typeof name === "string") &&
    typeof value.database.operationsStoreOperational === "boolean" &&
    typeof value.database.liveRoomStoreOperational === "boolean" &&
    typeof value.database.localDevelopmentStorageActive === "boolean" &&
    isRecord(value.realtime) &&
    typeof value.realtime.status === "string" &&
    typeof value.realtime.activeStreams === "number" &&
    isRecord(value.youtube) &&
    typeof value.youtube.status === "string" &&
    typeof value.youtube.broadcastStatus === "string" &&
    isRecord(value.pwa) &&
    typeof value.pwa.status === "string" &&
    isRecord(value.push) &&
    typeof value.push.configured === "boolean" &&
    typeof value.push.storageConfigured === "boolean" &&
    typeof value.push.storageMode === "string" &&
    typeof value.push.deliveryLifecycle === "string" &&
    (value.push.deliverySummary === null ||
      isPushDeliverySummary(value.push.deliverySummary)) &&
    (value.applicationVersion === null ||
      typeof value.applicationVersion === "string") &&
    Array.isArray(value.recentErrors) &&
    value.recentErrors.every(
      (entry) =>
        isRecord(entry) &&
        typeof entry.method === "string" &&
        typeof entry.path === "string" &&
        typeof entry.errorName === "string" &&
        typeof entry.occurredAt === "string" &&
        (entry.supabaseError === undefined ||
          isSupabaseErrorDiagnostics(entry.supabaseError)),
    )
  );
}

function isSupabaseErrorDiagnostics(
  value: unknown,
): value is SupabaseErrorDiagnostics {
  return (
    isRecord(value) &&
    typeof value.httpStatus === "number" &&
    (value.code === null || typeof value.code === "string") &&
    (value.message === null || typeof value.message === "string") &&
    (value.details === null || typeof value.details === "string") &&
    (value.hint === null || typeof value.hint === "string") &&
    typeof value.bodyTooLarge === "boolean" &&
    (value.causeName === null || typeof value.causeName === "string")
  );
}

function isPushDeliverySummary(value: unknown): value is PushDeliverySummary {
  return (
    isRecord(value) &&
    [
      "pendingDeliveries",
      "processingDeliveries",
      "deliveredNotifications",
      "failedDeliveries",
      "retryableFailures",
      "expiredSubscriptions",
    ].every((key) => {
      const count = value[key];
      return (
        typeof count === "number" &&
        Number.isSafeInteger(count) &&
        count >= 0
      );
    }) &&
    (value.lastSuccessfulDelivery === null ||
      typeof value.lastSuccessfulDelivery === "string")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
