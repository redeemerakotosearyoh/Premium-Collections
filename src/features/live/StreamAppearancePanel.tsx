import { useEffect, useState } from "react";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { Button } from "../../components/ui/Button";
import type { StreamAppearanceSettings } from "./sharedLiveSessionContext";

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
  onAdjustmentStart?: (control: "saturation" | "clarity") => void;
  onAdjustmentEnd?: (control: "saturation" | "clarity") => void;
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
  onAdjustmentStart,
  onAdjustmentEnd,
}: StreamAppearancePanelProps) {
  const [draft, setDraft] = useState({
    saturation: appearance.saturation,
    clarity: appearance.clarity,
  });

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setDraft({
        saturation: appearance.saturation,
        clarity: appearance.clarity,
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [appearance.clarity, appearance.saturation]);

  const changeControl = (
    control: "saturation" | "clarity",
    value: number,
  ) => {
    const next = {
      ...draft,
      [control]: value,
    };
    setDraft(next);
    onPreviewChange(next);
  };

  return (
    <section aria-labelledby="stream-appearance-heading" className="grid gap-5">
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
            Enhance the colours and clarity of your livestream.
          </p>
        </div>
      </div>

      <div className="grid gap-6">
        <label className="grid gap-3">
          <span className="flex items-center justify-between gap-3 text-sm font-semibold">
            <span>Colour Saturation</span>
            <span className="tabular-nums text-[#B8E65C]">
              {draft.saturation}%
            </span>
          </span>
          <input
            aria-label="Colour Saturation"
            className="stream-appearance-slider w-full"
            disabled={!editable || isBusy}
            max="200"
            min="50"
            onPointerDown={() => onAdjustmentStart?.("saturation")}
            onPointerUp={() => onAdjustmentEnd?.("saturation")}
            onTouchEnd={() => onAdjustmentEnd?.("saturation")}
            onChange={(event) =>
              changeControl("saturation", Number(event.target.value))
            }
            type="range"
            value={draft.saturation}
          />
        </label>

        <label className="grid gap-3">
          <span className="flex items-center justify-between gap-3 text-sm font-semibold">
            <span>Stream Clarity</span>
            <span className="tabular-nums text-[#B8E65C]">
              {draft.clarity}%
            </span>
          </span>
          <input
            aria-label="Stream Clarity"
            className="stream-appearance-slider w-full"
            disabled={!editable || isBusy}
            max="150"
            min="50"
            onPointerDown={() => onAdjustmentStart?.("clarity")}
            onPointerUp={() => onAdjustmentEnd?.("clarity")}
            onTouchEnd={() => onAdjustmentEnd?.("clarity")}
            onChange={(event) =>
              changeControl("clarity", Number(event.target.value))
            }
            type="range"
            value={draft.clarity}
          />
        </label>
      </div>

      <p className="text-xs leading-5 text-white/60">
        Clarity uses a safe contrast enhancement. Cross-origin YouTube iframes
        cannot receive genuine pixel sharpening or selective skin refinement.
      </p>

      {error && (
        <p className="text-xs leading-5 text-red-200" role="alert">
          {error}
        </p>
      )}

      {editable && (
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-10"
            disabled={isBusy}
            onClick={() => void onSave?.()}
            type="button"
          >
            {isBusy ? "Saving…" : "Save Changes"}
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
            className="min-h-10"
            disabled={isBusy}
            onClick={onResetPreview}
            type="button"
            variant="subtle"
          >
            <RotateCcw aria-hidden="true" size={15} />
            Reset to Original
          </Button>
        </div>
      )}
    </section>
  );
}
