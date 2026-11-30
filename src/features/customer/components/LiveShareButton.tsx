import { useState } from "react";
import { Share2 } from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { buildLiveRoomUrl } from "../liveRoomLinks";

type LiveShareButtonProps = {
  videoId: string | null;
};

export function LiveShareButton({ videoId }: LiveShareButtonProps) {
  const [feedback, setFeedback] = useState("");

  async function handleShare() {
    if (!videoId) {
      return;
    }

    const url = buildLiveRoomUrl(videoId);

    if (navigator.share) {
      try {
        await navigator.share({
          title: "Daavi's Live",
          text: "Join the live shopping stream on Daavi's Live.",
          url,
        });
        setFeedback("Live link shared.");
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
      }
    }

    try {
      await navigator.clipboard.writeText(url);
      setFeedback("Live link copied. Share it on WhatsApp, SMS, or anywhere.");
    } catch (error) {
      if (
        error instanceof DOMException ||
        error instanceof TypeError
      ) {
        setFeedback(`Copy this Daavi's Live link: ${url}`);
        return;
      }

      throw error;
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        aria-describedby="live-share-feedback"
        className="min-h-10 border-white/20 bg-white/10 px-3 text-white hover:bg-white/20"
        disabled={!videoId}
        onClick={() => void handleShare()}
        variant="secondary"
      >
        <Share2 aria-hidden="true" size={16} />
        <span>Share live</span>
      </Button>
      <span
        aria-live="polite"
        className="max-w-64 text-right text-[0.65rem] leading-4 text-white/75"
        id="live-share-feedback"
        role="status"
      >
        {feedback || (!videoId ? "Connect a stream to share it." : "")}
      </span>
    </div>
  );
}
