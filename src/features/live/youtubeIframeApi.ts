export type YouTubePlayerOptions = {
  width?: string;
  height?: string;
  videoId?: string;
  playerVars?: Record<string, number | string>;
  events: {
    onReady: (event: YouTubePlayerReadyEvent) => void;
    onStateChange: (event: YouTubePlayerStateEvent) => void;
    onError: (event: YouTubePlayerErrorEvent) => void;
  };
};

export type YouTubePlayer = {
  destroy: () => void;
  getIframe: () => HTMLIFrameElement;
  getVideoUrl: () => string;
  getPlayerState: () => number;
  getCurrentTime: () => number;
  getDuration: () => number;
  isMuted: () => boolean;
  mute: () => void;
  playVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (volume: number) => void;
  unMute: () => void;
};

export type YouTubeIframeApi = {
  Player: new (
    element: HTMLElement | HTMLIFrameElement,
    options: YouTubePlayerOptions,
  ) => YouTubePlayer;
  PlayerState: {
    ENDED: number;
    UNSTARTED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
};

type YouTubeWindow = Window & {
  YT?: YouTubeIframeApi;
  onYouTubeIframeAPIReady?: () => void;
};

export type YouTubePlayerReadyEvent = { target: YouTubePlayer };
export type YouTubePlayerStateEvent = { data: number; target: YouTubePlayer };
export type YouTubePlayerErrorEvent = { data: number };

let apiPromise: Promise<YouTubeIframeApi> | null = null;

export function loadYouTubeIframeApi(): Promise<YouTubeIframeApi> {
  const youtubeWindow = window as YouTubeWindow;
  if (youtubeWindow.YT?.Player) {
    return Promise.resolve(youtubeWindow.YT);
  }
  if (apiPromise) {
    return apiPromise;
  }

  const request = new Promise<YouTubeIframeApi>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    const script = existingScript ?? document.createElement("script");
    const previousCallback = youtubeWindow.onYouTubeIframeAPIReady;
    let settled = false;
    let callbackInvoked = false;
    const timeout = window.setTimeout(
      () => fail(new Error("Timed out loading the YouTube player API.")),
      15_000,
    );

    function restoreCallback() {
      if (youtubeWindow.onYouTubeIframeAPIReady === onReady) {
        youtubeWindow.onYouTubeIframeAPIReady = previousCallback;
      }
    }

    function fail(error: Error) {
      if (settled) {
        return;
      }
      settled = true;
      window.clearTimeout(timeout);
      restoreCallback();
      reject(error);
    }

    function onReady() {
      if (settled || callbackInvoked) {
        return;
      }
      callbackInvoked = true;
      const api = youtubeWindow.YT;
      if (!api?.Player) {
        fail(new Error("The YouTube player API did not initialize."));
        return;
      }
      settled = true;
      window.clearTimeout(timeout);
      restoreCallback();
      resolve(api);
      if (previousCallback && previousCallback !== onReady) {
        try {
          previousCallback();
        } catch (error) {
          console.error("The existing YouTube API callback failed.", error);
        }
      }
    }

    youtubeWindow.onYouTubeIframeAPIReady = onReady;
    script.addEventListener(
      "error",
      () => fail(new Error("Could not load the YouTube player API.")),
      { once: true },
    );
    script.addEventListener(
      "load",
      () => {
        if (youtubeWindow.YT?.Player) {
          onReady();
        }
      },
      { once: true },
    );

    if (!existingScript) {
      script.async = true;
      script.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(script);
    }
  });

  apiPromise = request;
  void request.catch(() => {
    if (apiPromise === request) {
      apiPromise = null;
    }
  });
  return request;
}
