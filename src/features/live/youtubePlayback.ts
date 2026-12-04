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
      return "Loading the YouTube player.";
    case "ready":
      return "YouTube video is ready. Start it in the player.";
    case "playing":
      return "The YouTube video is playing.";
    case "paused":
      return "The YouTube video is paused.";
    case "buffering":
      return "YouTube is buffering or reconnecting.";
    case "ended":
      return "The YouTube broadcast ended.";
    case "unavailable":
      return "This YouTube video is private, unavailable, or does not allow embedding.";
    case "error":
      return "The YouTube video could not be verified. Reload the player or check the broadcast link.";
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
      return "PAUSED";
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
