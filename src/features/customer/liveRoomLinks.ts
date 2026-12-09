const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

export function isValidYouTubeVideoId(videoId: string): boolean {
  return YOUTUBE_VIDEO_ID_PATTERN.test(videoId);
}

export function getLiveRoomVideoId(pathname: string): string | null {
  const match = pathname.match(/^\/live\/([A-Za-z0-9_-]{11})\/?$/);
  return match?.[1] ?? null;
}

export function buildLiveRoomUrl(
  videoId: string,
  sessionId: string,
  appOrigin: string,
): string {
  if (!isValidYouTubeVideoId(videoId)) {
    throw new Error("Cannot create a live link for an invalid video ID.");
  }
  if (!sessionId.trim()) {
    throw new Error("Cannot create a live link without a session ID.");
  }

  const url = new URL(`/live/${videoId}`, appOrigin);
  url.searchParams.set("sessionId", sessionId.trim());
  return url.toString();
}
