import { useEffect, useRef } from "react";
import {
  buildYouTubeEmbedUrl,
} from "./youtubeLiveUrl";
import {
  getYouTubePlaybackMessage,
  type YouTubePlaybackState,
} from "./youtubePlayback";
import {
  loadYouTubeIframeApi,
  type YouTubePlayer,
} from "./youtubeIframeApi";

const playerReadyTimeoutMs = 15_000;

type YouTubeLivePlayerProps = {
  videoId: string;
  title: string;
  className?: string;
  remotePauseState?: boolean;
  onStatusChange?: (state: YouTubePlaybackState) => void;
  onPlayerReady?: (player: YouTubePlayer | null) => void;
};

export function YouTubeLivePlayer({
  videoId,
  title,
  className,
  remotePauseState,
  onStatusChange,
  onPlayerReady,
}: YouTubeLivePlayerProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const statusCallbackRef = useRef(onStatusChange);
  const playerReadyCallbackRef = useRef(onPlayerReady);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const remotePauseStateRef = useRef<boolean | null>(null);

  useEffect(() => {
    statusCallbackRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    playerReadyCallbackRef.current = onPlayerReady;
  }, [onPlayerReady]);

  useEffect(() => {
    let active = true;
    let player: YouTubePlayer | null = null;
    let playerReady = false;
    let playerFailed = false;
    let readyTimeout: number | null = null;

    const clearReadyTimeout = () => {
      if (readyTimeout !== null) {
        window.clearTimeout(readyTimeout);
        readyTimeout = null;
      }
    };

    statusCallbackRef.current?.({
      status: "checking",
      message: getYouTubePlaybackMessage("checking"),
    });

    void loadYouTubeIframeApi()
      .then((api) => {
        const iframe = iframeRef.current;
        if (!active || !iframe) {
          return;
        }

        player = new api.Player(iframe, {
          events: {
            onReady: ({ target }) => {
              playerReady = true;
              playerRef.current = target;
              if (remotePauseStateRef.current === true) {
                target.pauseVideo();
              }
              clearReadyTimeout();
              if (!active) {
                return;
              }
              playerReadyCallbackRef.current?.(target);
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
              playerFailed = true;
              clearReadyTimeout();
              if (!active) {
                return;
              }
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
        if (!playerReady && !playerFailed) {
          readyTimeout = window.setTimeout(() => {
            if (!active || playerReady || playerFailed) {
              return;
            }
            playerFailed = true;
            statusCallbackRef.current?.({
              status: "error",
              message:
                "The YouTube player did not respond. Check browser access and whether embedding is allowed, then retry.",
            });
          }, playerReadyTimeoutMs);
        }
      })
      .catch((error: unknown) => {
        playerFailed = true;
        clearReadyTimeout();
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
      clearReadyTimeout();
      playerRef.current = null;
      playerReadyCallbackRef.current?.(null);
      player?.destroy();
    };
  }, [videoId]);

  useEffect(() => {
    if (remotePauseState === undefined) {
      return;
    }
    const previousState = remotePauseStateRef.current;
    remotePauseStateRef.current = remotePauseState;
    if (!playerRef.current) return;

    if (remotePauseState && previousState !== true) {
      playerRef.current.pauseVideo();
    } else if (
      !remotePauseState &&
      previousState === true
    ) {
      playerRef.current.playVideo();
    }
  }, [remotePauseState, videoId]);

  const iframeUrl = buildYouTubeEmbedUrl(videoId, window.location.origin);

  return (
    <iframe
      className={className}
      allow="autoplay; encrypted-media; picture-in-picture"
      allowFullScreen
      ref={iframeRef}
      referrerPolicy="strict-origin-when-cross-origin"
      src={iframeUrl}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }}
      title={title}
    />
  );
}
