import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import mtnMomoLogo from "../../assets/mtn-momo-logo.png";
import whatsappGlyph from "../../assets/whatsapp-glyph-green.svg";

const WHATSAPP_DISPLAY_NUMBER = "0553437660";
const WHATSAPP_CHAT_NUMBER = "233553437660";
const MOMO_NUMBER = "0242187026";

type LiveContactDetailsProps = {
  className?: string;
};

async function copyTextToClipboard(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    return;
  } catch {
    const activeElement = document.activeElement;
    const fallbackInput = document.createElement("textarea");
    fallbackInput.value = value;
    fallbackInput.setAttribute("readonly", "");
    fallbackInput.style.position = "fixed";
    fallbackInput.style.left = "-9999px";
    document.body.append(fallbackInput);
    try {
      fallbackInput.focus();
      fallbackInput.select();
      if (!document.execCommand("copy")) {
        throw new Error("Clipboard copy was not available.");
      }
    } finally {
      fallbackInput.remove();
      if (activeElement instanceof HTMLElement) {
        activeElement.focus();
      }
    }
  }
}

export function LiveContactDetails({
  className = "",
}: LiveContactDetailsProps) {
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  function showCopyStatus(status: string) {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    setCopyStatus(status);
    copyTimerRef.current = window.setTimeout(() => {
      setCopyStatus(null);
      copyTimerRef.current = null;
    }, 3000);
  }

  async function handleCopyMomoNumber() {
    setCopyStatus(null);
    try {
      await copyTextToClipboard(MOMO_NUMBER);
      showCopyStatus("MoMo number copied!");
    } catch {
      showCopyStatus("Could not copy MoMo number. Please copy it manually.");
    }
  }

  return (
    <div
      aria-label="WhatsApp and MoMo contact details"
      className={`live-contact-details ${className}`}
      onClick={(event) => event.stopPropagation()}
      role="group"
    >
      <a
        aria-label={`Open WhatsApp chat with ${WHATSAPP_DISPLAY_NUMBER}`}
        className="live-contact-details__item live-contact-details__whatsapp"
        href={`https://wa.me/${WHATSAPP_CHAT_NUMBER}`}
        rel="noopener noreferrer"
        target="_blank"
        title="Open WhatsApp chat in a new tab"
      >
        <img
          alt=""
          className="live-contact-details__brand-logo live-contact-details__brand-logo--whatsapp"
          height={20}
          src={whatsappGlyph}
          width={20}
        />
        <span className="live-contact-details__label">WhatsApp</span>
        <span className="live-contact-details__number">
          {WHATSAPP_DISPLAY_NUMBER}
        </span>
        <ArrowUpRight
          aria-hidden="true"
          className="live-contact-details__open-icon"
          size={13}
        />
      </a>
      <button
        aria-label={`Copy MTN MoMo number ${MOMO_NUMBER}`}
        className="live-contact-details__item live-contact-details__momo"
        onClick={() => void handleCopyMomoNumber()}
        title="Copy MTN MoMo number"
        type="button"
      >
        <img
          alt=""
          className="live-contact-details__brand-logo live-contact-details__brand-logo--momo"
          height={22}
          src={mtnMomoLogo}
          width={22}
        />
        <span className="live-contact-details__label">MoMo</span>
        <span className="live-contact-details__number">{MOMO_NUMBER}</span>
        {copyStatus === "MoMo number copied!" ? (
          <Check aria-hidden="true" size={13} />
        ) : (
          <Copy aria-hidden="true" size={13} />
        )}
      </button>
      {copyStatus && (
        <span className="live-contact-details__status" role="status">
          {copyStatus}
        </span>
      )}
    </div>
  );
}
