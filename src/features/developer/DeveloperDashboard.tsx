import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  CircleHelp,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { setPwaUpdateDeferred } from "../pwa/registerServiceWorker";
import { useSharedYouTubeConnection as useSharedConnection } from "../live/useSharedYouTubeConnection";
import { useSharedLiveSession } from "../live/useSharedLiveSession";
import {
  getYouTubePlaybackLabel,
  INITIAL_YOUTUBE_PLAYBACK,
} from "../live/youtubePlayback";
import { YouTubeLivePlayer } from "../live/YouTubeLivePlayer";
import { isVerifiedLiveConnection } from "../live/sharedYouTubeConnectionContext";
import { getDeveloperSessionToken } from "./devAdminAuth";
import { DeveloperLiveMonitor } from "./DeveloperLiveMonitor";
import { DatabaseControlCentreWorkspace } from "./DatabaseControlCentreWorkspace";
import { useSharedLiveOperations } from "../live/useSharedLiveOperations";
import {
  developerNavigation,
  type DeveloperSection,
} from "./developerSections";

export function DeveloperDashboard({
  onLogout,
  onNavigate,
  section,
  sessionExpiresAt,
}: {
  onLogout: () => void;
  onNavigate: (path: string) => void;
  section: DeveloperSection;
  sessionExpiresAt: number;
}) {
  const activeSection = developerNavigation.find((item) => item.id === section);
  const sectionDescription: Record<DeveloperSection, string> = {
    overview: "A live snapshot of shared broadcast and app-session operations.",
    "live-operations":
      "Manage the shared YouTube connection, Daavi's Live session, comments, claims, and announcements.",
    "people-moderation":
      "Review and remove live comments. Account-level moderation is unavailable until the backend supports it.",
    "system-health":
      "Inspect service health, app updates, delivery diagnostics, and database tools.",
  };

  return (
    <div className="min-h-[100svh] bg-canvas text-primary">
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex min-h-[4.5rem] max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-control bg-charcoal text-lime">
              <Activity aria-hidden="true" size={19} />
            </span>
            <div>
              <p className="font-heading text-sm font-bold tracking-tight">
                Daavi&apos;s Live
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
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1440px] gap-5 px-4 py-5 sm:px-8 sm:py-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-8">
        <nav
          aria-label="Developer sections"
          className="flex min-w-0 gap-2 overflow-x-auto pb-1 lg:sticky lg:top-6 lg:h-fit lg:flex-col lg:overflow-visible lg:pb-0"
        >
          {developerNavigation.map(({ icon: Icon, id, label }) => (
            <button
              aria-current={section === id ? "page" : undefined}
              className={`flex min-h-11 shrink-0 items-center gap-3 rounded-control px-3 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20 lg:w-full lg:whitespace-normal ${
                section === id
                  ? "bg-charcoal text-white"
                  : "bg-white text-secondary hover:text-primary lg:bg-transparent lg:hover:bg-white"
              }`}
              key={id}
              onClick={() => onNavigate(`/developer/dashboard/${id}`)}
              type="button"
            >
              <Icon aria-hidden="true" className="shrink-0" size={17} />
              <span className="whitespace-nowrap lg:whitespace-normal">{label}</span>
            </button>
          ))}
        </nav>

        <main className="min-w-0">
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
          {section === "overview" && (
            <OverviewWorkspace onNavigate={onNavigate} />
          )}
          {section === "live-operations" && (
            <DeveloperLiveMonitor
              controlsWorkspace={
                <LiveOperationsWorkspace onNavigate={onNavigate} />
              }
              onNavigate={onNavigate}
            />
          )}
          {section === "people-moderation" && (
            <PeopleModerationWorkspace onNavigate={onNavigate} />
          )}
          {section === "system-health" && (
            <SystemHealthWorkspace
              onNavigate={onNavigate}
              sessionExpiresAt={sessionExpiresAt}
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
  const isVerified = Boolean(isVerifiedLiveConnection(connection));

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
              connection and Daavi&apos;s Live session state.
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
          Open Live Control
          <ArrowRight aria-hidden="true" size={16} />
        </Button>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <OverviewStatusCard
          label="YouTube connection"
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
              ? "Verified connection; broadcast playback can still depend on YouTube and browser availability."
              : "A saved URL alone does not confirm an active broadcast."
          }
          isError={Boolean(error)}
        />
        <OverviewStatusCard
          label="Daavi's Live app session"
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
          isError={Boolean(session.error)}
        />
        <OverviewStatusCard
          label="Loaded live comments"
          value={
            operations.isLoading
              ? "Loading"
              : operations.error
                ? "Unavailable"
                : operations.snapshot?.messages.length.toLocaleString() ?? "Unavailable"
          }
          detail={
            operations.error ??
            "Count reflects messages currently returned by the shared operations API."
          }
          isError={Boolean(operations.error)}
        />
      </div>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-heading text-base font-semibold">
              Operational shortcuts
            </h2>
            <p className="mt-1 text-sm leading-6 text-secondary">
              Jump to the existing shared tools instead of duplicating live-room controls.
            </p>
          </div>
          <Button
            onClick={() => onNavigate("/developer/dashboard/system-health")}
            variant="secondary"
          >
            System health & app management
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

function OverviewStatusCard({
  label,
  value,
  detail,
  isError = false,
}: {
  label: string;
  value: string;
  detail: string;
  isError?: boolean;
}) {
  return (
    <Card padding="compact">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className={`mt-2 font-heading text-lg font-semibold ${isError ? "text-error" : "text-primary"}`}>
        {value}
      </p>
      <p className="mt-2 text-xs leading-5 text-secondary">{detail}</p>
    </Card>
  );
}

function PeopleModerationWorkspace({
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
              Customer account controls are not available
            </h2>
            <p className="mt-2 text-sm leading-6 text-secondary">
              The current backend does not provide an administrative customer directory,
              user-level mute or suspension controls, or a customer reports queue.
              No placeholder actions are shown here.
            </p>
            <p className="mt-2 text-sm leading-6 text-secondary">
              You can review and remove inappropriate live comments below. Adding account
              management requires a separately authorized backend API and data policies.
            </p>
          </div>
        </div>
      </Card>
      <DeveloperLiveMonitor
        initialWorkspace="comments"
        onNavigate={onNavigate}
        showNavigation={false}
      />
      <Button
        className="justify-self-start"
        onClick={() => onNavigate("/developer/dashboard/live-operations")}
        variant="secondary"
      >
        Open all Live Control tools
        <ArrowRight aria-hidden="true" size={16} />
      </Button>
    </div>
  );
}

function SystemHealthWorkspace({
  onNavigate,
  sessionExpiresAt,
}: {
  onNavigate: (path: string) => void;
  sessionExpiresAt: number;
}) {
  return (
    <div className="grid gap-4">
      <DeveloperHealthWorkspace />
      <DeveloperLiveMonitor
        initialWorkspace="history"
        onNavigate={onNavigate}
        showNavigation={false}
      />
      <AppUpdatesWorkspace />
      <SettingsWorkspace sessionExpiresAt={sessionExpiresAt} />
    </div>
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
  recentErrors: { method: string; path: string; errorName: string; occurredAt: string }[];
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

function DeveloperHealthWorkspace() {
  const [health, setHealth] = useState<DeveloperHealth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    setError(null);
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
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "System health could not be read.",
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading text-base font-semibold">System health</h2>
          <p className="mt-1 text-sm leading-6 text-secondary">
            Backend, persistence, realtime transport, push configuration and integration state.
          </p>
        </div>
        <Button disabled={isLoading} onClick={() => void refresh()} variant="secondary">
          {isLoading ? "Checking…" : "Refresh"}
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
                <HealthValue label="Realtime" value={`${health.realtime.status} · ${health.realtime.activeStreams} streams`} />
                <HealthValue label="YouTube" value={`${health.youtube.status} · broadcast ${health.youtube.broadcastStatus}`} />
              </dl>
            </section>
            <section aria-label="Push notifications">
              <h3 className="mb-2 text-sm font-semibold">Push notifications</h3>
              <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <HealthValue label="Push delivery" value={health.push.configured ? "configured" : "not configured"} />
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
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="mt-3 text-xs leading-5 text-muted">
            Push storage: {health.push.storageConfigured ? "configured" : "not configured"} ·
            checked {formatDate(health.checkedAt)}. Mutating RPCs are not
            executed by health probes. YouTube broadcast status is not verifiable here.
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
      <dd className="mt-1 break-words font-medium text-primary">{value}</dd>
    </div>
  );
}

function LiveOperationsWorkspace({
  onNavigate,
}: {
  onNavigate: (path: string) => void;
}) {
  const { connection, error, isLoading, disconnect, markEnded } =
    useSharedConnection();
  const liveSession = useSharedLiveSession();
  const [sessionActionError, setSessionActionError] = useState<string | null>(
    null,
  );
  const [sessionActionMessage, setSessionActionMessage] = useState<
    string | null
  >(null);
  const [isUpdatingSession, setIsUpdatingSession] = useState(false);
  const endedVideoId = useRef<string | null>(null);
  const [playbackEntry, setPlaybackEntry] = useState(() => ({
    videoId: connection?.videoId ?? null,
    state: INITIAL_YOUTUBE_PLAYBACK,
  }));
  const playback =
    playbackEntry.videoId === connection?.videoId
      ? playbackEntry.state
      : INITIAL_YOUTUBE_PLAYBACK;

  useEffect(() => {
    setPwaUpdateDeferred(
      "developer-live-operations",
      isVerifiedLiveConnection(connection),
    );
    return () => setPwaUpdateDeferred("developer-live-operations", false);
  }, [connection]);

  const isSessionVerified = Boolean(
    liveSession.session && !liveSession.isLoading && !liveSession.error,
  );
  const isSessionLive =
    isSessionVerified && liveSession.session?.status === "live";
  const isConnectionVerified = Boolean(
    !isLoading && !error && isVerifiedLiveConnection(connection),
  );

  async function handleToggleSession() {
    setSessionActionError(null);
    setSessionActionMessage(null);
    if (!isSessionVerified || !liveSession.session) {
      setSessionActionError(
        "The Daavi's Live app-session status is unavailable. Refresh it before changing the session.",
      );
      return;
    }
    setIsUpdatingSession(true);
    try {
      const result =
        liveSession.session?.status === "live"
          ? await liveSession.endSession(getDeveloperSessionToken())
          : await liveSession.startSession(getDeveloperSessionToken());
      setSessionActionMessage(
        result.session.status === "live"
          ? "Daavi's Live app session is now active."
          : "Daavi's Live app session has ended. The YouTube broadcast was not stopped.",
      );
    } catch (requestError) {
      setSessionActionError(
        requestError instanceof Error
          ? requestError.message
          : "The Daavi's Live session could not be updated.",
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
              Paste the active YouTube video link. This updates the same room
              used by the owner dashboard and customers.
            </p>
          </div>
          <ConnectionBadge
            connection={connection}
            error={error}
            isLoading={isLoading}
          />
        </div>

        <p className="mt-4 text-sm leading-5 text-secondary">
          Both admin roles use the same backend-verified YouTube broadcast.
          Connection changes are made from the shared connect route.
        </p>
        {connection && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted">
              {connection.status === "live"
                ? `Verified at ${connection.verifiedAt ? formatDate(connection.verifiedAt) : "unknown"}`
                : connection.status === "ended"
                  ? "The previous broadcast has ended."
                  : "This saved link is not verified as an active broadcast."}
            </p>
            {isConnectionVerified && (
              <Button
                onClick={() =>
                  void disconnect(getDeveloperSessionToken()).catch(
                    (disconnectError: unknown) =>
                      setSessionActionError(
                        disconnectError instanceof Error
                          ? disconnectError.message
                          : "The shared stream could not be disconnected.",
                      ),
                  )
                }
                variant="secondary"
              >
                Disconnect stream
              </Button>
            )}
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(15rem,0.7fr)]">
        <Card className="p-0">
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
            <h2 className="font-heading text-sm font-semibold">Video preview</h2>
            <Badge variant={error ? "error" : connection ? "success" : "neutral"}>
              {error ? "Status unavailable" : connection ? "URL connected" : "Not connected"}
            </Badge>
          </div>
          <div className="relative aspect-video overflow-hidden bg-charcoal">
            {!isLoading && !error && connection ? (
              <YouTubeLivePlayer
                className="absolute inset-0 size-full"
                onStatusChange={(state) =>
                  {
                    setPlaybackEntry({
                      videoId: connection?.videoId ?? null,
                      state,
                    });
                    if (
                      state.status === "ended" &&
                      connection &&
                      endedVideoId.current !== connection.videoId
                    ) {
                      endedVideoId.current = connection.videoId;
                      void markEnded(getDeveloperSessionToken()).catch(
                        (endError: unknown) =>
                          setSessionActionError(
                            endError instanceof Error
                              ? endError.message
                              : "The ended broadcast status could not be shared.",
                          ),
                      );
                    }
                  }
                }
                title="Shared YouTube Live preview"
                videoId={connection.videoId}
              />
            ) : (
              <div className="grid size-full place-items-center px-6 text-center text-sm text-white/70">
                {isLoading
                  ? "Loading the shared video connection…"
                  : error
                    ? "The shared YouTube connection could not be verified."
                    : "No YouTube video is connected to the shared room."}
              </div>
            )}
          </div>
          <p className="px-4 py-3 text-xs leading-5 text-muted sm:px-5" role="status">
            {isLoading
              ? "Checking the shared YouTube connection."
              : error
                ? `Connection status unavailable: ${error}`
                : connection
                  ? `${getYouTubePlaybackLabel(playback.status)} · ${playback.message}`
                  : "No shared YouTube video is connected. Broadcast status is unverified."}
            </p>
        </Card>

        <div className="grid content-start gap-4">
          <Card padding="compact">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-heading text-sm font-semibold">
                Daavi&apos;s Live session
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
            <Button
              className="mt-4 w-full"
              disabled={
                isUpdatingSession ||
                !isSessionVerified ||
                (liveSession.session?.status !== "live" && !isConnectionVerified)
              }
              onClick={() => void handleToggleSession()}
              variant={
                isSessionLive ? "secondary" : "primary"
              }
            >
              {isUpdatingSession
                ? "Updating session…"
                : !isSessionVerified
                  ? "Session status unavailable"
                  : isSessionLive
                    ? "End Daavi's Live app session"
                    : "Start Daavi's Live app session"}
            </Button>
            {isSessionVerified &&
              !isSessionLive &&
              !isConnectionVerified && (
              <p className="mt-2 text-xs leading-5 text-muted">
                Connect a YouTube video before starting the customer session.
              </p>
              )}
          </Card>
          <Card padding="compact">
            <h2 className="font-heading text-sm font-semibold">
              Open an interface
            </h2>
            <div className="mt-3 grid gap-2">
              <Button
                onClick={() =>
                  onNavigate(
                    isConnectionVerified && connection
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
        ? "An update is waiting for safe activation."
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
              ? "An update is waiting for safe activation."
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

function SettingsWorkspace({
  sessionExpiresAt,
}: {
  sessionExpiresAt: number;
}) {
  return (
    <div className="grid gap-4">
      <Card>
        <div className="flex items-start gap-3">
          <ShieldCheck aria-hidden="true" className="mt-0.5 text-secondary" size={19} />
          <div>
            <h2 className="font-heading text-base font-semibold">
              Developer session
            </h2>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-[10rem_1fr]">
              <dt className="text-muted">Signed in as</dt>
              <dd className="font-medium">Developer</dd>
              <dt className="text-muted">Session expires</dt>
              <dd className="font-medium">{formatDate(sessionExpiresAt)}</dd>
            </dl>
            <p className="mt-4 text-xs leading-5 text-muted">
              Credentials and password hashes are not available in this dashboard.
            </p>
          </div>
        </div>
        <div className="mt-5 flex items-center gap-2 border-t border-border pt-4 text-xs text-muted">
          <Wrench aria-hidden="true" size={15} />
          Developer access and connection changes are authenticated by the backend.
        </div>
      </Card>
      <PushTestWorkspace />
      <DatabaseControlCentreWorkspace />
    </div>
  );
}

function PushTestWorkspace() {
  const [confirmed, setConfirmed] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    sent: number;
    failed: number;
    removedExpired: number;
    subscribed: number;
  } | null>(null);

  async function sendTestNotification() {
    setError(null);
    setResult(null);
    setIsSending(true);
    try {
      const token = getDeveloperSessionToken();
      const response = await fetch("/api/dev-admin/push/test", {
        method: "POST",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirm: true }),
      });
      const text = await response.text();
      if (!text.trim()) {
        throw new Error("Push test returned an empty response.");
      }
      const payload = JSON.parse(text) as unknown;
      if (!response.ok) {
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : `Push test failed (HTTP ${response.status}).`,
        );
      }
      if (
        !isRecord(payload) ||
        typeof payload.sent !== "number" ||
        typeof payload.failed !== "number" ||
        typeof payload.removedExpired !== "number" ||
        typeof payload.subscribed !== "number"
      ) {
        throw new Error("Push test returned invalid delivery details.");
      }
      setResult({
        sent: payload.sent,
        failed: payload.failed,
        removedExpired: payload.removedExpired,
        subscribed: payload.subscribed,
      });
      setConfirmed(false);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Push notification test failed.",
      );
    } finally {
      setIsSending(false);
    }
  }

  return (
    <Card>
      <h2 className="font-heading text-base font-semibold">Push notification test</h2>
      <p className="mt-1 text-sm leading-6 text-secondary">
        Sends a clearly labelled diagnostic notification to every currently
        subscribed device. This is a real push, not a local preview.
      </p>
      <label className="mt-4 flex items-start gap-2 text-sm leading-5 text-secondary">
        <input
          checked={confirmed}
          className="mt-1"
          onChange={(event) => setConfirmed(event.target.checked)}
          type="checkbox"
        />
        I understand this sends a notification to all subscribed devices.
      </label>
      <Button
        className="mt-4"
        disabled={!confirmed || isSending}
        onClick={() => void sendTestNotification()}
        variant="secondary"
      >
        {isSending ? "Sending test…" : "Send diagnostic notification"}
      </Button>
      {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
      {result && (
        <p className="mt-3 text-sm leading-6 text-secondary" role="status">
          Sent {result.sent} of {result.subscribed}; failed {result.failed};
          removed expired {result.removedExpired}.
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
    <Badge variant="success">URL connected</Badge>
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
        typeof entry.occurredAt === "string",
    )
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
