import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { Button } from "../../components/ui/Button";
import type { StreamAppearanceSettings } from "./sharedLiveSessionContext";

type AppearanceControl = "saturation" | "clarity";

type StreamAppearancePanelProps = {
  appearance: StreamAppearanceSettings;
  editable: boolean;
  isBusy?: boolean;
  error?: string | null;
  onPreviewChange: (settings: {
    saturation: number;
    clarity: number;
  }) => void;
  onSave?: () => Promise<void>;
  onDiscard?: () => void;
  onResetPreview?: () => void;
  className?: string;
  compact?: boolean;
  appliesToNativeOutput?: boolean;
  focusedControl?: AppearanceControl | null;
  onAdjustmentStart?: (control: AppearanceControl) => void;
  onAdjustmentEnd?: (control: AppearanceControl) => void;
  saveLabel?: string;
};

export function StreamAppearancePanel({
  appearance,
  editable,
  isBusy = false,
  error = null,
  onPreviewChange,
  onSave,
  onDiscard,
  onResetPreview,
  className,
  compact = false,
  appliesToNativeOutput = false,
  focusedControl = null,
  onAdjustmentStart,
  onAdjustmentEnd,
  saveLabel = "Save Changes",
}: StreamAppearancePanelProps) {
  const changeControl = (control: AppearanceControl, value: number) => {
    onAdjustmentStart?.(control);
    const next = {
      saturation: appearance.saturation,
      clarity: appearance.clarity,
      [control]: value,
    };
    onPreviewChange(next);
  };

  return (
    <section
      aria-labelledby="stream-appearance-heading"
      className={`grid gap-5${className ? ` ${className}` : ""}`}
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full border border-white/15 bg-white/10 text-[#B8E65C]">
          <SlidersHorizontal aria-hidden="true" size={19} />
        </span>
        <div>
          <h2
            className="font-heading text-lg font-semibold tracking-tight"
            id="stream-appearance-heading"
          >
            Stream Appearance
          </h2>
          <p className="mt-1 text-sm leading-6 text-white/70">
            {appliesToNativeOutput
              ? "On Android, saved adjustments affect the camera preview and outgoing YouTube broadcast."
              : compact
                ? "Preview only. It does not change YouTube output."
                : "Preview adjustments change how video appears in this app, not the outgoing YouTube broadcast."}
          </p>
        </div>
      </div>

      <div className="grid gap-6">
        <label className="grid gap-3">
          <span className="flex items-center justify-between gap-3 text-sm font-semibold">
            <span>Colour Saturation</span>
            <span className="tabular-nums text-[#B8E65C]">
              {appearance.saturation}%
            </span>
          </span>
          <input
            aria-label="Colour Saturation"
            className={`stream-appearance-slider w-full${
              focusedControl === "saturation" ? " is-focused" : ""
            }`}
            disabled={!editable || isBusy}
            max="200"
            min="50"
            onBlur={() => onAdjustmentEnd?.("saturation")}
            onKeyDown={() => onAdjustmentStart?.("saturation")}
            onKeyUp={() => onAdjustmentEnd?.("saturation")}
            onChange={(event) =>
              changeControl("saturation", Number(event.target.value))
            }
            onPointerCancel={() => onAdjustmentEnd?.("saturation")}
            onPointerDown={() => onAdjustmentStart?.("saturation")}
            onPointerUp={() => onAdjustmentEnd?.("saturation")}
            type="range"
            value={appearance.saturation}
          />
        </label>

        <label className="grid gap-3">
          <span className="flex items-center justify-between gap-3 text-sm font-semibold">
            <span>Stream Clarity</span>
            <span className="tabular-nums text-[#B8E65C]">
              {appearance.clarity}%
            </span>
          </span>
          <input
            aria-label="Stream Clarity"
            className={`stream-appearance-slider w-full${
              focusedControl === "clarity" ? " is-focused" : ""
            }`}
            disabled={!editable || isBusy}
            max="150"
            min="50"
            onBlur={() => onAdjustmentEnd?.("clarity")}
            onKeyDown={() => onAdjustmentStart?.("clarity")}
            onKeyUp={() => onAdjustmentEnd?.("clarity")}
            onChange={(event) =>
              changeControl("clarity", Number(event.target.value))
            }
            onPointerCancel={() => onAdjustmentEnd?.("clarity")}
            onPointerDown={() => onAdjustmentStart?.("clarity")}
            onPointerUp={() => onAdjustmentEnd?.("clarity")}
            type="range"
            value={appearance.clarity}
          />
        </label>
      </div>

      <p className="text-xs leading-5 text-white/60">
        {compact
          ? "Clarity adjusts contrast; it does not sharpen pixels."
          : "Clarity uses a safe contrast enhancement. Cross-origin YouTube iframes cannot receive genuine pixel sharpening or selective skin refinement."}
      </p>

      {error && (
        <p className="text-xs leading-5 text-red-200" role="alert">
          {error}
        </p>
      )}

      {editable && (
        <div className="owner-live-studio__appearance-actions flex flex-wrap gap-2">
          <Button
            className="min-h-10"
            disabled={isBusy}
            onClick={() => void onSave?.()}
            type="button"
          >
            {isBusy ? "Saving…" : saveLabel}
          </Button>
          <Button
            className="min-h-10"
            disabled={isBusy}
            onClick={onDiscard}
            type="button"
            variant="secondary"
          >
            Discard
          </Button>
          <Button
            aria-label={compact ? "Reset to original" : undefined}
            className="min-h-10"
            disabled={isBusy}
            onClick={onResetPreview}
            type="button"
            variant="subtle"
          >
            <RotateCcw aria-hidden="true" size={15} />
            {compact ? "Reset" : "Reset to Original"}
          </Button>
        </div>
      )}
    </section>
  );
}
