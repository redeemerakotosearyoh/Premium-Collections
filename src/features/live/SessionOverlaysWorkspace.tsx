import { useState, type FormEvent } from "react";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";
import type {
  SharedBusinessSettings,
  SharedLiveSessionOverlay,
} from "./useSharedLiveOperations";

type SessionOverlaysWorkspaceProps = {
  sessionId: string | null;
  sessionStatus: "live" | "offline";
  overlays: SharedLiveSessionOverlay[];
  businessSettings?: SharedBusinessSettings | null;
  onSave: (
    message: string | null,
    position: SharedLiveSessionOverlay["position"],
    textSize: number,
  ) => Promise<void>;
  isBusy: boolean;
  error?: string | null;
  dark?: boolean;
};

const fieldClass =
  "min-h-10 rounded-control border border-border bg-white px-3 text-sm text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20";

const positionOptions: {
  value: SharedLiveSessionOverlay["position"];
  label: string;
}[] = [
  { value: "top-left", label: "Upper left" },
  { value: "top-center", label: "Top" },
  { value: "top-right", label: "Upper right" },
  { value: "center-left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "center-right", label: "Right" },
  { value: "bottom-left", label: "Lower left" },
  { value: "bottom-center", label: "Bottom" },
  { value: "bottom-right", label: "Lower right" },
];

export function SessionOverlaysWorkspace({
  sessionId,
  sessionStatus,
  overlays,
  businessSettings = null,
  onSave,
  isBusy,
  error,
  dark = false,
}: SessionOverlaysWorkspaceProps) {
  const activeOverlay = overlays.find(
    (overlay) => overlay.isActive && overlay.isPinned,
  );
  const activeVersion = activeOverlay
    ? `${activeOverlay.id}:${activeOverlay.updatedAt}:${activeOverlay.textSize}`
    : "none";
  const [draft, setDraft] = useState({
    source: activeVersion,
    value: activeOverlay?.message ?? "",
    position: activeOverlay?.position ?? "top-center",
    textSize: activeOverlay?.textSize ?? 20,
  });
  const message =
    draft.source === activeVersion
      ? draft.value
      : activeOverlay?.message ?? "";
  const position =
    draft.source === activeVersion
      ? draft.position
      : activeOverlay?.position ?? "top-center";
  const textSize =
    draft.source === activeVersion
      ? draft.textSize
      : activeOverlay?.textSize ?? 20;
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const liveSession = sessionStatus === "live" && sessionId !== null;
  const mobileMoneyNumber = businessSettings?.mobileMoneyNumber.trim() ?? "";
  const mobileMoneyAccountName =
    businessSettings?.mobileMoneyAccountName.trim() ?? "";
  const mobileMoneyMessage = mobileMoneyNumber
    ? `Mobile Money: ${mobileMoneyNumber}${mobileMoneyAccountName ? ` · ${mobileMoneyAccountName}` : ""}`
    : "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!liveSession) {
      setFormError("Pinned text can only be changed during an active live session.");
      return;
    }
    const trimmedMessage = message.trim();
    if (!trimmedMessage || trimmedMessage.length > 280) {
      setFormError("Enter pinned text of 1 to 280 characters.");
      return;
    }

    setFormError(null);
    setNotice(null);
    try {
      await onSave(trimmedMessage, position, textSize);
      setNotice("Pinned text updated.");
    } catch (saveError) {
      setFormError(
        normalizeUserFacingError(saveError, "Pinned text could not be updated."),
      );
    }
  }

  async function removePinnedText() {
    setFormError(null);
    setNotice(null);
    try {
      await onSave(null, position, textSize);
      setDraft({ source: activeVersion, value: "", position, textSize });
      setNotice("Pinned text removed from the customer video.");
    } catch (saveError) {
      setFormError(
        normalizeUserFacingError(saveError, "Pinned text could not be removed."),
      );
    }
  }

  return (
    <Card
      className={
        dark
          ? "border-white/10 bg-white/[0.05] text-white backdrop-blur-md"
          : undefined
      }
    >
      <h2 className="font-heading text-base font-semibold">Pin text</h2>
      {mobileMoneyMessage && (
        <Button
          className="mt-4"
          disabled={!liveSession || isBusy}
          onClick={() => {
            setDraft({
              source: activeVersion,
              value: mobileMoneyMessage,
              position,
              textSize,
            });
            setFormError(null);
            setNotice(null);
          }}
          type="button"
          variant="secondary"
        >
          Use saved Mobile Money details
        </Button>
      )}
      {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
      <form className="mt-4 grid gap-3" onSubmit={(event) => void submit(event)}>
        <label className="grid gap-1 text-xs font-medium">
          Message
          <textarea
            className={`${fieldClass} min-h-24 py-2`}
            disabled={!liveSession || isBusy}
            maxLength={280}
            onChange={(event) => {
              setDraft({
                source: activeVersion,
                value: event.target.value,
                position,
                textSize,
              });
            }}
            placeholder="Type the message to pin on the live video"
            value={message}
          />
        </label>
        <label className="grid gap-1 text-xs font-medium">
          Position
          <select
            className={fieldClass}
            disabled={!liveSession || isBusy}
            onChange={(event) => {
              setDraft({
                source: activeVersion,
                value: message,
                position: event.target.value as SharedLiveSessionOverlay["position"],
                textSize,
              });
            }}
            value={position}
          >
            {positionOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-2 text-xs font-medium">
          Text size: <span className="font-semibold">{textSize}px</span>
          <input
            aria-label="Pinned text size"
            aria-valuetext={`${textSize} pixels`}
            className="min-h-8 w-full cursor-pointer accent-[#b8e65c]"
            disabled={!liveSession || isBusy}
            max={32}
            min={14}
            onChange={(event) => {
              setDraft({
                source: activeVersion,
                value: message,
                position,
                textSize: Number(event.target.value),
              });
            }}
            step={2}
            type="range"
            value={textSize}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            className="live-pin-text-submit"
            disabled={!liveSession || isBusy || !message.trim()}
            type="submit"
            variant="primary"
          >
            {isBusy ? "Saving..." : activeOverlay ? "Update text" : "Pin text"}
          </Button>
          {activeOverlay && (
            <Button
              disabled={!liveSession || isBusy}
              onClick={() => void removePinnedText()}
              type="button"
              variant="secondary"
            >
              Remove pinned text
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
    </Card>
  );
}
