import { useState, type FormEvent } from "react";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import type { SharedLiveSessionOverlay } from "./useSharedLiveOperations";

type EditableOverlay = Omit<
  SharedLiveSessionOverlay,
  | "id"
  | "createdAt"
  | "updatedAt"
  | "createdByRole"
  | "createdByIdentity"
  | "updatedByRole"
  | "updatedByIdentity"
> & { id?: string | null };

type SessionOverlaysWorkspaceProps = {
  sessionId: string | null;
  sessionStatus: "live" | "offline";
  overlays: SharedLiveSessionOverlay[];
  onSave: (overlay: EditableOverlay) => Promise<void>;
  isBusy: boolean;
  error?: string | null;
  dark?: boolean;
};

const fieldClass =
  "min-h-10 rounded-control border border-border bg-white px-3 text-sm text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20";

export function SessionOverlaysWorkspace({
  sessionId,
  sessionStatus,
  overlays,
  onSave,
  isBusy,
  error,
  dark = false,
}: SessionOverlaysWorkspaceProps) {
  const [editing, setEditing] = useState<SharedLiveSessionOverlay | null>(null);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [position, setPosition] =
    useState<SharedLiveSessionOverlay["position"]>("top-center");
  const [isActive, setIsActive] = useState(true);
  const [isPinned, setIsPinned] = useState(true);
  const [expiresAt, setExpiresAt] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const liveSession = sessionStatus === "live" && sessionId !== null;

  function startEditing(overlay: SharedLiveSessionOverlay) {
    setEditing(overlay);
    setTitle(overlay.title);
    setMessage(overlay.message);
    setPosition(overlay.position);
    setIsActive(overlay.isActive);
    setIsPinned(overlay.isPinned);
    setExpiresAt(
      overlay.expiresAt ? new Date(overlay.expiresAt).toISOString().slice(0, 16) : "",
    );
    setFormError(null);
    setNotice(null);
  }

  function clearForm() {
    setEditing(null);
    setTitle("");
    setMessage("");
    setPosition("top-center");
    setIsActive(true);
    setIsPinned(true);
    setExpiresAt("");
    setFormError(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const activeSessionId = typeof sessionId === "string" ? sessionId : null;
    if (sessionStatus !== "live" || activeSessionId === null) {
      setFormError("Overlays can only be changed during an active live session.");
      return;
    }
    setFormError(null);
    setNotice(null);
    try {
      await onSave({
        id: editing?.id ?? null,
        sessionId: activeSessionId,
        title,
        message,
        position,
        isActive,
        isPinned,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      });
      setNotice(editing ? "Overlay updated." : "Overlay created.");
      clearForm();
    } catch (saveError) {
      setFormError(
        saveError instanceof Error ? saveError.message : "The overlay could not be saved.",
      );
    }
  }

  async function deactivate(overlay: SharedLiveSessionOverlay) {
    try {
      await onSave({
        id: overlay.id,
        sessionId: overlay.sessionId,
        title: overlay.title,
        message: overlay.message,
        position: overlay.position,
        isActive: false,
        isPinned: false,
        expiresAt: overlay.expiresAt,
      });
      setNotice("Overlay removed from the live video. Its history is retained.");
    } catch (saveError) {
      setFormError(
        saveError instanceof Error ? saveError.message : "The overlay could not be removed.",
      );
    }
  }

  return (
    <div className="grid gap-4">
      <Card className={dark ? "border-white/10 bg-[#202020] text-white" : undefined}>
        <h2 className="font-heading text-base font-semibold">Session text overlays</h2>
        <p className={`mt-1 text-sm leading-6 ${dark ? "text-white/65" : "text-secondary"}`}>
          These overlays are shared with customers for this live session only. Ending
          the Daavi&apos;s Live session deactivates them but keeps their history.
        </p>
        {sessionStatus !== "live" && (
          <p className="mt-3 text-sm text-warning" role="status">
            The session is offline. Existing overlays are read-only.
          </p>
        )}
        {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
        <form className="mt-4 grid gap-3" onSubmit={(event) => void submit(event)}>
          <label className="grid gap-1 text-xs font-medium">
            Short title (optional)
            <input
              className={fieldClass}
              disabled={!liveSession || isBusy}
              maxLength={100}
              onChange={(event) => setTitle(event.target.value)}
              value={title}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium">
            Message
            <textarea
              className={`${fieldClass} min-h-20 py-2`}
              disabled={!liveSession || isBusy}
              maxLength={280}
              onChange={(event) => setMessage(event.target.value)}
              required
              value={message}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs font-medium">
              Video position
              <select
                className={fieldClass}
                disabled={!liveSession || isBusy}
                onChange={(event) =>
                  setPosition(event.target.value as SharedLiveSessionOverlay["position"])
                }
                value={position}
              >
                <option value="top-center">Top-centre</option>
                <option value="bottom-center">Bottom-centre</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs font-medium">
              Optional expiry
              <input
                className={fieldClass}
                disabled={!liveSession || isBusy}
                onChange={(event) => setExpiresAt(event.target.value)}
                type="datetime-local"
                value={expiresAt}
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="inline-flex items-center gap-2">
              <input
                checked={isActive}
                disabled={!liveSession || isBusy}
                onChange={(event) => setIsActive(event.target.checked)}
                type="checkbox"
              />
              Active
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                checked={isPinned}
                disabled={!liveSession || isBusy}
                onChange={(event) => setIsPinned(event.target.checked)}
                type="checkbox"
              />
              Pinned on customer video
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!liveSession || isBusy} type="submit">
              {editing ? "Save overlay" : "Create overlay"}
            </Button>
            {editing && (
              <Button onClick={clearForm} type="button" variant="secondary">
                Cancel edit
              </Button>
            )}
          </div>
          {(formError || notice) && (
            <p
              className={`text-sm ${formError ? "text-error" : "text-success"}`}
              role={formError ? "alert" : "status"}
            >
              {formError ?? notice}
            </p>
          )}
        </form>
        <ul className="mt-5 grid gap-3">
          {overlays.map((overlay) => (
            <li
              className={`flex flex-wrap items-start justify-between gap-3 border-t pt-3 ${
                dark ? "border-white/10" : "border-border"
              }`}
              key={overlay.id}
            >
              <div className="min-w-0">
                {overlay.title && <p className="font-medium">{overlay.title}</p>}
                <p className="whitespace-pre-wrap text-sm leading-5">{overlay.message}</p>
                <p className={`mt-1 text-xs ${dark ? "text-white/55" : "text-muted"}`}>
                  {overlay.position === "top-center" ? "Top-centre" : "Bottom-centre"}
                  {" · "}
                  {overlay.isActive && overlay.isPinned ? "Pinned" : "Not visible"}
                  {overlay.updatedByRole ? ` · updated by ${overlay.updatedByRole.replace("-", " ")}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  disabled={!liveSession || isBusy}
                  onClick={() => startEditing(overlay)}
                  type="button"
                  variant="secondary"
                >
                  Edit
                </Button>
                {(overlay.isActive || overlay.isPinned) && (
                  <Button
                    disabled={!liveSession || isBusy}
                    onClick={() => void deactivate(overlay)}
                    type="button"
                    variant="secondary"
                  >
                    Remove
                  </Button>
                )}
              </div>
            </li>
          ))}
          {overlays.length === 0 && (
            <li className={`border-t pt-3 text-sm ${dark ? "border-white/10 text-white/55" : "border-border text-muted"}`}>
              No session overlays have been created.
            </li>
          )}
        </ul>
      </Card>
    </div>
  );
}
