const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const supportedHosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

export const INVALID_YOUTUBE_LIVE_URL =
  "Invalid YouTube Live link. Please enter a valid YouTube Live URL.";

export const NO_ACTIVE_YOUTUBE_LIVE =
  "No active live stream found. The broadcaster is not currently live on YouTube. Please start the broadcast and try again.";

export function parseYouTubeLiveUrl(value: string): string | null {
  if (!value.trim() || value.length > 2048) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !supportedHosts.has(url.hostname.toLowerCase())
  ) {
    return null;
  }

  const pathSegments = url.pathname.split("/").filter(Boolean);
  let videoId: string | null = null;
  if (url.hostname.toLowerCase().endsWith("youtu.be")) {
    videoId = pathSegments.length === 1 ? pathSegments[0] : null;
  } else if (url.pathname === "/watch") {
    videoId = url.searchParams.get("v");
  } else if (
    ["live", "embed"].includes(pathSegments[0] ?? "") &&
    pathSegments.length === 2
  ) {
    videoId = pathSegments[1];
  }

  return videoId && videoIdPattern.test(videoId) ? videoId : null;
}
