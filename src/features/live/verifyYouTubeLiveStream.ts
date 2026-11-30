import {
  loadYouTubeIframeApi,
  type YouTubePlayer,
} from "./youtubeIframeApi";
import { NO_ACTIVE_YOUTUBE_LIVE } from "./youtubeLiveUrl";

export type YouTubeLiveProbe = {
  promise: Promise<void>;
  cancel: () => void;
};

export function createYouTubeLiveProbe(
  container: HTMLElement,
  videoId: string,
): YouTubeLiveProbe {
  let player: YouTubePlayer | null = null;
  let settled = false;
  let ready = false;
  let playing = false;
  let timeout = 0;
  let resolveProbe: (() => void) | null = null;
  let rejectProbe: ((error: Error) => void) | null = null;

  const promise = new Promise<void>((resolve, reject) => {
    resolveProbe = resolve;
    rejectProbe = reject;
  });

  const cleanup = () => {
    window.clearTimeout(timeout);
    if (player) {
      const currentPlayer = player;
      player = null;
      currentPlayer.destroy();
    }
    container.replaceChildren();
  };

  const reject = (message: string) => {
    if (settled) {
      return;
    }
    settled = true;
    cleanup();
    rejectProbe?.(new Error(message));
  };

  const resolve = () => {
    if (settled) {
      return;
    }
    settled = true;
    cleanup();
    resolveProbe?.();
  };

  const verifyPlayingLive = () => {
    if (!ready || !playing || !player || settled) {
      return;
    }
    let videoData: ReturnType<YouTubePlayer["getVideoData"]>;
    try {
      videoData = player.getVideoData();
    } catch {
      reject("YouTube playback error. Please check the stream and try again.");
      return;
    }
    if (videoData.isLive === true) {
      resolve();
    } else {
      reject(NO_ACTIVE_YOUTUBE_LIVE);
    }
  };

  timeout = window.setTimeout(
    () => reject(NO_ACTIVE_YOUTUBE_LIVE),
    10_000,
  );
  void loadYouTubeIframeApi()
    .then((api) => {
      if (settled) {
        return;
      }

      const host = document.createElement("div");
      container.replaceChildren(host);
      try {
        player = new api.Player(host, {
          width: "320",
            height: "200",
          videoId,
          playerVars: {
            autoplay: 1,
            controls: 0,
            enablejsapi: 1,
            mute: 1,
            origin: window.location.origin,
            playsinline: 1,
          },
          events: {
            onReady: ({ target }) => {
              if (settled) {
                return;
              }
              ready = true;
              try {
                target.mute();
                target.playVideo();
              } catch {
                reject("YouTube playback error. Please check the stream and try again.");
                return;
              }
              verifyPlayingLive();
            },
            onStateChange: ({ data }) => {
              if (settled) {
                return;
              }
              if (data === api.PlayerState.PLAYING) {
                playing = true;
                verifyPlayingLive();
              }
            },
            onError: ({ data }) => {
              reject(getYouTubeProbeError(data));
            },
          },
        });
      } catch {
        reject("YouTube playback error. Please check the stream and try again.");
      }
    })
    .catch((error: unknown) => {
      if (!settled) {
        reject(
          error instanceof Error
            ? error.message
            : "Could not load the YouTube player API.",
        );
      }
    });

  return {
    promise,
    cancel: () => reject("YouTube live verification was canceled."),
  };
}

function getYouTubeProbeError(code: number): string {
  if (code === 2) {
    return "Invalid YouTube Live link. Please enter a valid YouTube Live URL.";
  }
  if (code === 100) {
    return "This YouTube video is unavailable or private. Please use a public live broadcast.";
  }
  if (code === 101 || code === 150) {
    return "Embedding is disabled for this YouTube video. Please use a broadcast that allows embedding.";
  }
  if (code === 5 || code === 153) {
    return "YouTube playback error. Please check the stream and try again.";
  }
  return `YouTube player error (${code}). Please check the stream and try again.`;
}
