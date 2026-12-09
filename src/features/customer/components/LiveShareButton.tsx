import { useId, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Copy,
  Mail,
  MessageSquareText,
  Send,
  X,
} from "lucide-react";
import { buildLiveRoomUrl } from "../liveRoomLinks";
import shareReferenceImage from "../../../assets/reference-share-icon.png";
import whatsappGlyph from "../../../assets/whatsapp-glyph-green.svg";
import { Button } from "../../../components/ui/Button";

type LiveShareButtonProps = {
  videoId: string | null;
  sessionId: string | null;
};

export function LiveShareButton({ videoId, sessionId }: LiveShareButtonProps) {
  const shareOptionsId = useId();
  const shareFeedbackId = `${shareOptionsId}-feedback`;
  const [feedback, setFeedback] = useState("");
  const [isOpen, setIsOpen] = useState(false);

  const liveUrl =
    videoId && sessionId
      ? buildLiveRoomUrl(videoId, sessionId, window.location.origin)
      : "";
  const shareMessage = "Join Premium Collections Live Shopping now.";
  const encodedShareText = encodeURIComponent(`${shareMessage} ${liveUrl}`);
  const facebookMessengerUrl = `fb-messenger://share?link=${encodeURIComponent(liveUrl)}`;
  const telegramShareUrl = `tg://msg_url?url=${encodeURIComponent(liveUrl)}&text=${encodeURIComponent(shareMessage)}`;

  function startShareIntent(platform: string) {
    setFeedback(
      `Opening ${platform} if installed. If it is unavailable, copy the page link below.`,
    );
  }

  async function copyLiveUrl() {
    if (!liveUrl) return;
    try {
      await navigator.clipboard.writeText(liveUrl);
      setFeedback("Live link copied.");
    } catch (error) {
      if (error instanceof DOMException || error instanceof TypeError) {
        setFeedback("Clipboard unavailable. Select and copy the page link.");
        return;
      }
      throw error;
    }
  }

  return (
    <div className="live-share-control">
      <Button
        aria-label="Share this live stream"
        aria-describedby={shareFeedbackId}
        aria-controls={shareOptionsId}
        aria-expanded={isOpen}
        className="live-share-control__button"
        disabled={!videoId}
        onClick={() => setIsOpen((open) => !open)}
        variant="secondary"
        type="button"
      >
        <img
          alt=""
          className="live-reference-share-image"
          height="26"
          src={shareReferenceImage}
          width="26"
        />
        <span className="live-action-label">Share</span>
      </Button>
      {isOpen && liveUrl
        ? createPortal(
            <div
              aria-labelledby={`${shareOptionsId}-title`}
              className="live-share-options"
              id={shareOptionsId}
              role="group"
            >
              <div className="live-share-options__header">
                <h2 id={`${shareOptionsId}-title`}>Share</h2>
                <button
                  aria-label="Close share options"
                  className="live-share-options__close"
                  onClick={(event) => {
                    event.stopPropagation();
                    setIsOpen(false);
                  }}
                  type="button"
                >
                  <X aria-hidden="true" size={18} />
                </button>
              </div>
              <div className="live-share-options__grid">
                <a
                  aria-label="Choose a WhatsApp contact"
                  className="live-share-option"
                  href={`whatsapp://send?text=${encodedShareText}`}
                  onClick={() => startShareIntent("WhatsApp")}
                  title="Open WhatsApp to choose a recipient"
                >
                  <span className="live-share-option__icon live-share-option__icon--whatsapp">
                    <img
                      alt=""
                      className="live-share-option__brand-logo"
                      height={26}
                      src={whatsappGlyph}
                      width={26}
                    />
                  </span>
                  <span>WhatsApp</span>
                </a>
                <a
                  aria-label="Choose a Facebook Messenger contact"
                  className="live-share-option"
                  href={facebookMessengerUrl}
                  onClick={() => startShareIntent("Facebook Messenger")}
                  title="Open Facebook Messenger to choose a recipient"
                >
                  <span className="live-share-option__icon live-share-option__icon--facebook">
                    <span aria-hidden="true">f</span>
                  </span>
                  <span>Facebook</span>
                </a>
                <a
                  aria-label="Choose an SMS recipient"
                  className="live-share-option"
                  href={`sms:?body=${encodedShareText}`}
                  onClick={() => startShareIntent("SMS")}
                  title="Open messages to choose a recipient"
                >
                  <span className="live-share-option__icon live-share-option__icon--sms">
                    <MessageSquareText aria-hidden="true" size={20} />
                  </span>
                  <span>SMS</span>
                </a>
                <a
                  aria-label="Choose a Telegram contact"
                  className="live-share-option"
                  href={telegramShareUrl}
                  onClick={() => startShareIntent("Telegram")}
                  title="Open Telegram to choose a recipient"
                >
                  <span className="live-share-option__icon live-share-option__icon--telegram">
                    <Send aria-hidden="true" size={19} />
                  </span>
                  <span>Telegram</span>
                </a>
                <a
                  aria-label="Choose an email recipient"
                  className="live-share-option"
                  href={`mailto:?subject=${encodeURIComponent("Premium Collections Live Shopping")}&body=${encodedShareText}`}
                  onClick={() => startShareIntent("Email")}
                  title="Open email to choose a recipient"
                >
                  <span className="live-share-option__icon live-share-option__icon--email">
                    <Mail aria-hidden="true" size={19} />
                  </span>
                  <span>Email</span>
                </a>
              </div>
              <div className="live-share-options__link">
                <div className="live-share-options__link-heading">
                  <h3>Page Link</h3>
                  {feedback === "Live link copied." && (
                    <span className="live-share-options__copied">
                      <Check aria-hidden="true" size={13} />
                      Link copied
                    </span>
                  )}
                </div>
                <div className="live-share-options__link-field">
                  <input aria-label="Page link" readOnly value={liveUrl} />
                  <button
                    aria-label="Copy page link"
                    onClick={() => void copyLiveUrl()}
                    type="button"
                  >
                    {feedback === "Live link copied." ? (
                      <Check aria-hidden="true" size={18} />
                    ) : (
                      <Copy aria-hidden="true" size={18} />
                    )}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
      <span
        aria-live="polite"
        className="live-share-control__feedback"
        id={shareFeedbackId}
        role="status"
      >
        {feedback}
      </span>
    </div>
  );
}
