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
  message: "Checking YouTube playback.",
};

export function getYouTubePlaybackMessage(
  status: YouTubePlaybackStatus,
): string {
  switch (status) {
    case "checking":
      return "Checking YouTube playback.";
    case "ready":
      return "YouTube player ready; waiting for playback. Live status is unverified.";
    case "playing":
      return "YouTube video playing; live broadcast status is unverified.";
    case "paused":
      return "YouTube video is paused; live broadcast status is unverified.";
    case "buffering":
      return "YouTube is buffering or reconnecting; live status is unverified.";
    case "ended":
      return "YouTube playback ended; broadcast status is unverified.";
    case "unavailable":
      return "This YouTube video is private, unavailable, or does not allow embedding.";
    case "error":
      return "YouTube playback status could not be verified. The embedded player may still be available.";
  }
}

export function getYouTubePlaybackLabel(
  status: YouTubePlaybackStatus,
): string {
  switch (status) {
    case "checking":
    case "ready":
    case "paused":
      return "WAITING · LIVE UNVERIFIED";
    case "playing":
      return "PLAYING · LIVE UNVERIFIED";
    case "buffering":
      return "RECONNECTING · LIVE UNVERIFIED";
    case "ended":
      return "ENDED · LIVE UNVERIFIED";
    case "unavailable":
      return "VIDEO UNAVAILABLE";
    case "error":
      return "PLAYER STATUS UNAVAILABLE";
  }
}
