import { useEffect, useMemo, useState } from "react";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";
import type {
  SharedCustomerModeration,
  SharedLiveViewer,
} from "./useSharedLiveOperations";

type LiveViewerModerationWorkspaceProps = {
  viewers: SharedLiveViewer[];
  viewerCount: number | null;
  moderation: SharedCustomerModeration[];
  isBusy: boolean;
  error?: string | null;
  onSetModeration: (
    customerId: string,
    customerName: string,
    action: "mute" | "block",
    enabled: boolean,
    muteDurationMinutes: number | null,
  ) => Promise<void>;
  dark?: boolean;
  readOnlyPreview?: boolean;
};

type IdentifiedViewer = Pick<SharedLiveViewer, "displayName"> & {
  customerId: string | null;
  isMuted: boolean;
  mutedUntil: string | null;
  isBlocked: boolean;
};

const muteDurations = [
  { minutes: 5, label: "5 minutes" },
  { minutes: 15, label: "15 minutes" },
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
] as const;

export function LiveViewerModerationWorkspace({
  viewers: activeViewers,
  viewerCount,
  moderation,
  isBusy,
  error,
  onSetModeration,
  dark = false,
  readOnlyPreview = false,
}: LiveViewerModerationWorkspaceProps) {
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [muteDurationMinutes, setMuteDurationMinutes] = useState(5);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setNow(Date.now()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (now === 0) return;
    const nextExpiry = moderation
      .filter(
        (record) =>
          record.isMuted &&
          record.mutedUntil !== null &&
          Date.parse(record.mutedUntil) > now,
      )
      .reduce<number | null>(
        (next, record) => {
          if (!record.mutedUntil) return next;
          const expiresAt = Date.parse(record.mutedUntil);
          return next === null || expiresAt < next ? expiresAt : next;
        },
        null,
      );
    if (nextExpiry === null) return;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.max(0, nextExpiry - now + 1),
    );
    return () => window.clearTimeout(timer);
  }, [moderation, now]);
  const viewers = useMemo(() => {
    const moderationById = new Map(
      moderation.map((record) => [record.customerId, record]),
    );
    return activeViewers
      .filter((viewer) => viewer.actorRole === "customer")
      .map((viewer): IdentifiedViewer => {
      const record = viewer.customerId
        ? moderationById.get(viewer.customerId)
        : undefined;
      return {
        customerId: viewer.customerId ?? null,
        displayName: viewer.displayName,
        isMuted:
          (record?.isMuted ?? false) &&
          (!record?.mutedUntil || Date.parse(record.mutedUntil) > now),
        mutedUntil: record?.mutedUntil ?? null,
        isBlocked: record?.isBlocked ?? false,
      };
      });
  }, [activeViewers, moderation, now]);

  async function toggleModeration(
    viewer: IdentifiedViewer,
    action: "mute" | "block",
    enabled: boolean,
    durationMinutes: number | null = null,
  ) {
    setActionError(null);
    setNotice(null);
    if (readOnlyPreview) {
      setActionError("Moderation is read-only in this development preview.");
      return;
    }
    if (!viewer.customerId) {
      setActionError("Viewer actions are unavailable.");
      return;
    }
    try {
      await onSetModeration(
        viewer.customerId,
        viewer.displayName,
        action,
        enabled,
        durationMinutes,
      );
      setNotice(enabled ? `${action === "mute" ? "Muted" : "Blocked"} ${viewer.displayName}.` : `${action === "mute" ? "Unmuted" : "Unblocked"} ${viewer.displayName}.`);
    } catch (requestError) {
      setActionError(
        normalizeUserFacingError(
          requestError,
          "Viewer moderation could not be updated.",
        ),
      );
    }
  }

  return (
    <Card
      className={
        dark
          ? "live-viewer-moderation--dark border-white/10 bg-white/[0.05] text-white backdrop-blur-md"
          : undefined
      }
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-heading text-base font-semibold">Viewers</h2>
        <strong className="font-heading text-lg tabular-nums">
          {viewerCount === null ? "—" : viewerCount.toLocaleString()}
        </strong>
      </div>
      {readOnlyPreview && (
        <p
          className={`mt-3 text-sm ${dark ? "text-white/70" : "text-muted"}`}
          role="status"
        >
          Sample viewers only. Mute and block actions are disabled in preview.
        </p>
      )}
      {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
      {(actionError || notice) && (
        <p
          className={`mt-3 text-sm ${actionError ? "text-error" : "text-success"}`}
          role={actionError ? "alert" : "status"}
        >
          {actionError ?? notice}
        </p>
      )}
      {viewers.length === 0 ? (
        <p className={`mt-4 text-sm ${dark ? "text-white/60" : "text-muted"}`}>No viewers</p>
      ) : (
        <ul className="mt-3 divide-y divide-border dark:divide-white/10">
          {viewers.map((viewer, index) => (
            <li
              className="grid gap-2 py-3 first:pt-0"
              key={viewer.customerId ?? `${viewer.displayName}-${index}`}
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <p className="break-all text-sm font-semibold">{viewer.displayName}</p>
                <span className="flex shrink-0 gap-1">
                  {viewer.isMuted && (
                    <span className="text-xs text-amber-200">
                      Muted
                      {viewer.mutedUntil
                        ? ` · ${Math.max(1, Math.ceil((Date.parse(viewer.mutedUntil) - now) / 60_000))}m`
                        : ""}
                    </span>
                  )}
                  {viewer.isBlocked && <span className="text-xs text-red-200">Blocked</span>}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!viewer.isMuted && (
                  <label className="sr-only" htmlFor={`mute-duration-${viewer.customerId ?? index}`}>
                    Mute duration for {viewer.displayName}
                  </label>
                )}
                {!viewer.isMuted && (
                  <select
                    className="live-viewer-moderation__duration"
                    disabled={readOnlyPreview || isBusy || !viewer.customerId}
                    id={`mute-duration-${viewer.customerId ?? index}`}
                    onChange={(event) => setMuteDurationMinutes(Number(event.target.value))}
                    value={muteDurationMinutes}
                  >
                    {muteDurations.map((duration) => (
                      <option key={duration.minutes} value={duration.minutes}>
                        {duration.label}
                      </option>
                    ))}
                  </select>
                )}
                <Button
                  className="live-viewer-moderation__action"
                  data-moderation-action="mute"
                  disabled={readOnlyPreview || isBusy || !viewer.customerId}
                  onClick={() =>
                    void toggleModeration(
                      viewer,
                      "mute",
                      !viewer.isMuted,
                      viewer.isMuted ? null : muteDurationMinutes,
                    )
                  }
                  type="button"
                  variant="secondary"
                >
                  {viewer.isMuted ? "Unmute" : "Mute"}
                </Button>
                <Button
                  className="live-viewer-moderation__action"
                  data-moderation-action="block"
                  disabled={readOnlyPreview || isBusy || !viewer.customerId}
                  onClick={() =>
                    void toggleModeration(viewer, "block", !viewer.isBlocked)
                  }
                  type="button"
                  variant="secondary"
                >
                  {viewer.isBlocked ? "Unblock" : "Block"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
