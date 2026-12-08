import { youtubeLivePlaybackPolicy } from "./youtubeLivePlaybackPolicy.js";

const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const supportedHosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

export const INVALID_YOUTUBE_LIVE_URL =
  "Paste the viewer-facing YouTube watch or Live link. Studio and Live Control Room links cannot be played here.";

export function buildYouTubeEmbedUrl(
  videoId: string,
  origin: string,
): string {
  if (!videoIdPattern.test(videoId)) {
    throw new TypeError("A valid YouTube video ID is required.");
  }

  const appOrigin = new URL(origin);
  if (
    (appOrigin.protocol !== "https:" && appOrigin.protocol !== "http:") ||
    appOrigin.origin !== origin
  ) {
    throw new TypeError("A valid application origin is required.");
  }

  const embedUrl = new URL(
    `/embed/${encodeURIComponent(videoId)}`,
    "https://www.youtube-nocookie.com",
  );
  embedUrl.search = new URLSearchParams({
    enablejsapi: "1",
    origin: appOrigin.origin,
    playsinline: String(youtubeLivePlaybackPolicy.playsinline),
    controls: String(youtubeLivePlaybackPolicy.controls),
    disablekb: String(youtubeLivePlaybackPolicy.disablekb),
    fs: String(youtubeLivePlaybackPolicy.fs),
    autoplay: String(youtubeLivePlaybackPolicy.autoplay),
    mute: String(youtubeLivePlaybackPolicy.mute),
    rel: String(youtubeLivePlaybackPolicy.rel),
  }).toString();
  return embedUrl.toString();
}

export function parseYouTubeLiveUrl(value: string): string | null {
  if (!value.trim() || value.length > 2048) {
    return null;
  }

  const trimmedValue = value.trim();
  const normalizedValue = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmedValue)
    ? trimmedValue
    : `https://${trimmedValue}`;
  let url: URL;
  try {
    url = new URL(normalizedValue);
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

export function getYouTubeVideoIdFromPlayerUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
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
  if (url.hostname.toLowerCase().endsWith("youtu.be")) {
    const [videoId, ...remainingPath] = url.pathname.split("/").filter(Boolean);
    return remainingPath.length === 0 && videoIdPattern.test(videoId ?? "")
      ? videoId
      : null;
  }
  const pathSegments = url.pathname.split("/").filter(Boolean);
  const videoId =
    url.pathname === "/watch"
      ? url.searchParams.get("v")
      : ["embed", "live"].includes(pathSegments[0] ?? "") &&
          pathSegments.length === 2
        ? pathSegments[1]
        : null;
  return videoId && videoIdPattern.test(videoId) ? videoId : null;
}
