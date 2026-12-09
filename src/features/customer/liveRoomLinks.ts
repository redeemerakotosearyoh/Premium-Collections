const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const LIVE_INVITATION_ORIGIN = "https://premium-collections.onrender.com";

export function isValidYouTubeVideoId(videoId: string): boolean {
  return YOUTUBE_VIDEO_ID_PATTERN.test(videoId);
}

export function buildLiveInvitationUrl(): string {
  return new URL("/live", LIVE_INVITATION_ORIGIN).toString();
}

export function getLiveRoomVideoId(pathname: string): string | null {
  const match = pathname.match(/^\/live\/([A-Za-z0-9_-]{11})\/?$/);
  return match?.[1] ?? null;
}

export function buildLiveRoomUrl(videoId: string): string {
  if (!isValidYouTubeVideoId(videoId)) {
    throw new Error("Cannot create a live link for an invalid video ID.");
  }

  return new URL(`/live/${videoId}`, window.location.origin).toString();
}
