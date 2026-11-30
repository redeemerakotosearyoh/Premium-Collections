import { useEffect, useRef } from "react";
import {
  getYouTubePlaybackMessage,
  type YouTubePlaybackState,
} from "./youtubePlayback";
import {
  loadYouTubeIframeApi,
  type YouTubePlayer,
} from "./youtubeIframeApi";

type YouTubeLivePlayerProps = {
  videoId: string;
  title: string;
  className?: string;
  onStatusChange?: (state: YouTubePlaybackState) => void;
};

export function YouTubeLivePlayer({
  videoId,
  title,
  className,
  onStatusChange,
}: YouTubeLivePlayerProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const statusCallbackRef = useRef(onStatusChange);

  useEffect(() => {
    statusCallbackRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    let active = true;
    let player: YouTubePlayer | null = null;

    void loadYouTubeIframeApi()
      .then((api) => {
        const iframe = iframeRef.current;
        if (!active || !iframe) {
          return;
        }

        player = new api.Player(iframe, {
          events: {
            onReady: () => {
              statusCallbackRef.current?.({
                status: "ready",
                message: getYouTubePlaybackMessage("ready"),
              });
            },
            onStateChange: ({ data }) => {
              const status =
                data === api.PlayerState.PLAYING
                  ? "playing"
                  : data === api.PlayerState.PAUSED
                    ? "paused"
                    : data === api.PlayerState.BUFFERING
                      ? "buffering"
                      : data === api.PlayerState.ENDED
                        ? "ended"
                        : "ready";
              statusCallbackRef.current?.({
                status,
                message: getYouTubePlaybackMessage(status),
              });
            },
            onError: ({ data }) => {
              const unavailable = data === 100 || data === 101 || data === 150;
              const status = unavailable ? "unavailable" : "error";
              const message =
                data === 100
                  ? "This YouTube video is private, unavailable, or has been removed."
                  : data === 101 || data === 150
                    ? "Embedding is disabled for this YouTube video."
                    : data === 2
                      ? "YouTube rejected this video ID. Check the URL and reconnect."
                      : data === 5
                        ? "This browser could not play the YouTube video."
                        : data === 153
                          ? "YouTube could not verify the embed origin. Try reloading the player."
                          : `YouTube player error (${data}).`;
              statusCallbackRef.current?.({
                status,
                message,
              });
            },
          },
        });
      })
      .catch((error: unknown) => {
        if (active) {
          statusCallbackRef.current?.({
            status: "error",
            message:
              error instanceof Error
                ? error.message
                : getYouTubePlaybackMessage("error"),
          });
        }
      });

    return () => {
      active = false;
      player?.destroy();
    };
  }, [videoId]);

  const iframeUrl = new URL(
    `/embed/${encodeURIComponent(videoId)}`,
    "https://www.youtube-nocookie.com",
  );
  iframeUrl.search = new URLSearchParams({
    enablejsapi: "1",
    origin: window.location.origin,
    playsinline: "1",
    controls: "1",
    rel: "0",
  }).toString();

  return (
    <iframe
      className={className}
      allow="autoplay; encrypted-media; picture-in-picture"
      allowFullScreen
      ref={iframeRef}
      referrerPolicy="strict-origin-when-cross-origin"
      src={iframeUrl.toString()}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }}
      title={title}
    />
  );
}
