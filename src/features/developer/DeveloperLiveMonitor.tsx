import {
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import {
  useSharedLiveOperations,
  type SharedAnnouncement,
  type SharedLiveClaim,
} from "../live/useSharedLiveOperations";
import { SessionOverlaysWorkspace } from "../live/SessionOverlaysWorkspace";
import { useSharedLiveSession } from "../live/useSharedLiveSession";
import { useSharedYouTubeConnection } from "../live/useSharedYouTubeConnection";
import {
  getYouTubePlaybackLabel,
  INITIAL_YOUTUBE_PLAYBACK,
} from "../live/youtubePlayback";
import { YouTubeLivePlayer } from "../live/YouTubeLivePlayer";
import { getDeveloperSessionToken } from "./devAdminAuth";
import { isVerifiedLiveConnection } from "../live/sharedYouTubeConnectionContext";

type MonitorWorkspace =
  | "controls"
  | "comments"
  | "claims"
  | "announcements"
  | "overlays"
  | "audience"
  | "history";

const monitorNavigation: { id: MonitorWorkspace; label: string }[] = [
  { id: "controls", label: "Live controls" },
  { id: "comments", label: "Comments" },
  { id: "claims", label: "W claims" },
  { id: "announcements", label: "Announcements & business info" },
  { id: "overlays", label: "Session overlays" },
  { id: "audience", label: "Audience" },
  { id: "history", label: "Session history" },
];

export function DeveloperLiveMonitor({
  onNavigate,
  controlsWorkspace,
  initialWorkspace = "controls",
  showNavigation = true,
}: {
  onNavigate: (path: string) => void;
  controlsWorkspace?: ReactNode;
  initialWorkspace?: MonitorWorkspace;
  showNavigation?: boolean;
}) {
  const [workspace, setWorkspace] =
    useState<MonitorWorkspace>(initialWorkspace);
  const token = getDeveloperSessionToken();
  const operations = useSharedLiveOperations({ token });
  const session = useSharedLiveSession();
  const connection = useSharedYouTubeConnection();
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  async function runAction(action: string, operation: () => Promise<unknown>) {
    setActionError(null);
    setActionMessage(null);
    setBusyAction(action);
    try {
      await operation();
      setActionMessage("The shared live-room data has been updated.");
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "The action could not be completed.",
      );
      throw error;
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="grid gap-4">
      {showNavigation && (
        <nav
          aria-label="Live Monitor workspaces"
          className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-7"
        >
          {monitorNavigation.map(({ id, label }) => (
            <button
              aria-current={workspace === id ? "page" : undefined}
              className={`min-h-10 rounded-control border px-3 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20 ${
                workspace === id
                  ? "border-charcoal bg-charcoal text-white"
                  : "border-border bg-white text-secondary hover:text-primary"
              }`}
              key={id}
              onClick={() => setWorkspace(id)}
              type="button"
            >
              {label}
            </button>
          ))}
        </nav>
      )}

      {actionError && (
        <p className="rounded-control bg-error-surface px-3 py-2 text-sm text-error" role="alert">
          {actionError}
        </p>
      )}
      {actionMessage && (
        <p className="rounded-control bg-success-surface px-3 py-2 text-sm text-success" role="status">
          {actionMessage}
        </p>
      )}

      {workspace === "controls" && (
        controlsWorkspace ?? <LiveControlsWorkspace
          connection={connection.connection}
          connectionError={connection.error}
          isConnectionLoading={connection.isLoading}
          onDisconnect={() =>
            runAction("connection", async () => {
              await connection.disconnect(token);
              setActionMessage("The shared YouTube stream was disconnected.");
            })
          }
          onNavigate={onNavigate}
          onSessionToggle={() =>
            runAction("session", async () => {
              if (session.session?.status === "live") {
                await session.endSession(token);
              } else {
                await session.startSession(token);
              }
            }).catch(() => undefined)
          }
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
          onRemove={(id) =>
            runAction("remove-comment", () => operations.removeMessage(id)).catch(
              () => undefined,
            )
          }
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
          onSave={(overlay) =>
            runAction("save-session-overlay", () =>
              operations.saveSessionOverlay(overlay),
            )
          }
          isBusy={busyAction !== null}
          error={operations.error}
        />
      )}
      {workspace === "audience" && (
        <AudienceWorkspace
          status={session.session?.status ?? "offline"}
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
  );
}

function LiveControlsWorkspace({
  connection,
  connectionError,
  isConnectionLoading,
  onDisconnect,
  onNavigate,
  onSessionToggle,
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
  onSessionToggle: () => Promise<void>;
  isBusy: boolean;
  session: ReturnType<typeof useSharedLiveSession>["session"];
  sessionError: string | null;
  sessionLoading: boolean;
}) {
  const [playbackEntry, setPlaybackEntry] = useState(() => ({
    videoId: connection?.videoId ?? null,
    state: INITIAL_YOUTUBE_PLAYBACK,
  }));
  const playback =
    playbackEntry.videoId === connection?.videoId
      ? playbackEntry.state
      : INITIAL_YOUTUBE_PLAYBACK;
  const isConnectionVerified = Boolean(
    !isConnectionLoading &&
      !connectionError &&
      isVerifiedLiveConnection(connection),
  );
  const isSessionVerified = Boolean(
    session && !sessionLoading && !sessionError,
  );
  const isSessionLive = isSessionVerified && session?.status === "live";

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
          <Badge variant={connectionError ? "error" : isConnectionVerified ? "success" : "neutral"}>
            {connectionError ? "Unavailable" : isConnectionVerified ? "URL connected" : "Not connected"}
          </Badge>
        </div>
        <p className="mt-4 text-sm leading-5 text-secondary">
          Only a backend-verified active broadcast opens the shared live room.
          All connection changes use the same guarded connect route.
        </p>
        {isConnectionVerified && (
          <Button className="mt-4" onClick={() => void onDisconnect()} variant="secondary">
            Disconnect stream
          </Button>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(16rem,0.7fr)]">
        <Card className="p-0">
          <div className="border-b border-border px-4 py-3">
            <h2 className="font-heading text-sm font-semibold">Live video preview</h2>
          </div>
          <div className="relative aspect-video overflow-hidden bg-charcoal">
            {isConnectionVerified && connection ? (
              <YouTubeLivePlayer
                className="absolute inset-0 size-full"
                onStatusChange={(state) =>
                  setPlaybackEntry({
                    videoId: connection?.videoId ?? null,
                    state,
                  })
                }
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
            <h2 className="font-heading text-sm font-semibold">Daavi&apos;s Live session</h2>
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
          <Button
            className="mt-4 w-full"
            disabled={isBusy || !isSessionVerified || (session?.status !== "live" && !isConnectionVerified)}
            onClick={() => void onSessionToggle()}
            variant={isSessionLive ? "secondary" : "primary"}
          >
            {!isSessionVerified
              ? "Session status unavailable"
              : isSessionLive
                ? "End Daavi's Live app session"
                : "Start Daavi's Live app session"}
          </Button>
          <p className="mt-3 text-xs leading-5 text-muted">
            Ending this Daavi&apos;s Live session does not stop the YouTube broadcast.
          </p>
        </Card>
      </div>

      <Card>
        <h2 className="font-heading text-sm font-semibold">Shared player controls</h2>
        <p className="mt-2 text-sm leading-6 text-secondary">
          Global pause and mute are unavailable: the current official YouTube embed
          does not provide a verified cross-viewer remote-control mechanism. Playback
          remains under each viewer&apos;s YouTube controls.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => onNavigate("/developer/dashboard/settings")} variant="secondary">
            Open developer settings
          </Button>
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
          </Button>
        </div>
      </Card>
    </>
  );
}

function CommentsWorkspace({
  messages,
  reactions,
  onRemove,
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
  onRemove: (id: string) => Promise<void>;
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
        requestError instanceof Error ? requestError.message : "The comment could not be sent.",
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
            maxLength={280}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Write as Developer"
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
                {item.removedAt ? (
                  <Badge variant="neutral">Removed</Badge>
                ) : (
                  <Button
                    disabled={isBusy}
                    onClick={() => void onRemove(item.id)}
                    variant="secondary"
                  >
                    Remove
                  </Button>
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
        requestError instanceof Error ? requestError.message : "The claim could not be saved.",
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
        requestError instanceof Error ? requestError.message : "The announcement could not be saved.",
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
        requestError instanceof Error ? requestError.message : "Business information could not be saved.",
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

function AudienceWorkspace({
  status,
  sessionError,
}: {
  status: "live" | "offline";
  sessionError: string | null;
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-heading text-base font-semibold">Audience and session</h2>
          <p className="mt-1 text-sm leading-6 text-secondary">
            Daavi&apos;s Live session state is authoritative for customer access.
          </p>
        </div>
        <Badge variant={sessionError ? "error" : status === "live" ? "success" : "neutral"}>
          {sessionError ? "Status unavailable" : status.toUpperCase()}
        </Badge>
      </div>
      {sessionError ? (
        <p className="mt-4 text-sm text-error" role="alert">{sessionError}</p>
      ) : (
        <p className="mt-4 text-sm leading-6 text-secondary">
          No verified concurrent viewer count is available. YouTube embed playback
          is not a reliable source of audience analytics.
        </p>
      )}
    </Card>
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
