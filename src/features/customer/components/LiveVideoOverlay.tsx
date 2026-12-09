import { Check, Copy, Pin } from "lucide-react";
import { useState } from "react";
import mtnMomoLogo from "../../../assets/mtn-momo-logo.png";

export type LiveVideoOverlayMessage = {
  id: string;
  message: string;
  position:
    | "top-left"
    | "top-center"
    | "top-right"
    | "center-left"
    | "center"
    | "center-right"
    | "bottom-left"
    | "bottom-center"
    | "bottom-right";
  textSize: number;
};

type LiveVideoOverlayProps = {
  overlay: LiveVideoOverlayMessage;
};

export function LiveVideoOverlay({ overlay }: LiveVideoOverlayProps) {
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const displayTextSize = Math.min(
    overlay.textSize,
    overlay.message.length > 200
      ? 18
      : overlay.message.length > 120
        ? 22
        : overlay.message.length > 60
          ? 26
          : 32,
  );
  const mobileMoneyNumber = /\b(?:mobile\s*money|momo)\b[^\d+]{0,40}(\+?\d[\d\s()-]{7,}\d)/i
    .exec(overlay.message)?.[1]
    ?.replace(/[^\d+]/g, "");

  async function copyMobileMoneyNumber() {
    if (!mobileMoneyNumber) return;
    if (!navigator.clipboard) {
      setCopyStatus("Clipboard is not available in this browser.");
      return;
    }
    try {
      await navigator.clipboard.writeText(mobileMoneyNumber);
      setCopyStatus("Mobile Money number copied.");
    } catch {
      setCopyStatus("Could not copy the Mobile Money number.");
    }
  }

  return (
    <div
      aria-label="Pinned live message"
      className={`live-video-overlay live-video-overlay--${overlay.position}`}
      role="group"
    >
      <div className="live-video-overlay__content">
        <span className="live-video-overlay__eyebrow">
          <Pin aria-hidden="true" size={13} />
          Pinned for this live
        </span>
        <p
          className="live-video-overlay__message"
          style={{ fontSize: `${displayTextSize}px` }}
        >
          {overlay.message}
        </p>
      </div>
      {mobileMoneyNumber && (
        <button
          aria-label="Copy MTN MoMo number"
          className="live-video-overlay__copy"
          onClick={() => void copyMobileMoneyNumber()}
          type="button"
        >
          <img
            alt=""
            className="live-video-overlay__momo-logo"
            height={20}
            src={mtnMomoLogo}
            width={20}
          />
          {copyStatus === "Mobile Money number copied." ? (
            <span>Number copied</span>
          ) : (
            <span>Copy MoMo number</span>
          )}
          {copyStatus === "Mobile Money number copied." ? (
            <Check aria-hidden="true" size={14} />
          ) : (
            <Copy aria-hidden="true" size={14} />
          )}
        </button>
      )}
      {copyStatus && (
        <p className="live-video-overlay__status" role="status">
          {copyStatus}
        </p>
      )}
    </div>
  );
}
