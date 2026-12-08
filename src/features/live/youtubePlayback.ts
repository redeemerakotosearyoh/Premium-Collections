export type YouTubePlaybackStatus =
  | "checking"
  | "ready"
  | "playing"
  | "paused"
  | "buffering"
  | "ended"
  | "unavailable"
  | "error";

export type YouTubePlaybackState = {
  status: YouTubePlaybackStatus;
  message: string;
};

export const INITIAL_YOUTUBE_PLAYBACK: YouTubePlaybackState = {
  status: "checking",
  message: "Checking the YouTube video.",
};

export function getYouTubePlaybackMessage(
  status: YouTubePlaybackStatus,
): string {
  switch (status) {
    case "checking":
      return "Connecting to the live stream…";
    case "ready":
      return "Preparing the live video…";
    case "playing":
      return "The live stream is playing.";
    case "paused":
      return "Resuming the live stream.";
    case "buffering":
      return "Loading the live stream…";
    case "ended":
      return "This live stream has ended.";
    case "unavailable":
      return "The video is temporarily unavailable. Please try again.";
    case "error":
      return "We couldn't reconnect to the video. Please try again shortly.";
  }
}

export function getYouTubePlaybackLabel(
  status: YouTubePlaybackStatus,
): string {
  switch (status) {
    case "checking":
      return "PLAYER LOADING";
    case "ready":
      return "READY · TAP TO PLAY";
    case "playing":
      return "PLAYING";
    case "paused":
      return "RESUMING LIVE";
    case "buffering":
      return "BUFFERING";
    case "ended":
      return "BROADCAST ENDED";
    case "unavailable":
      return "VIDEO UNAVAILABLE";
    case "error":
      return "PLAYER ERROR";
  }
}
