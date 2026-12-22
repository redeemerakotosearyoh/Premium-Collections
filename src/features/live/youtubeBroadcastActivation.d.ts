import type { YouTubeConnectionUpdateResult } from "./sharedYouTubeConnectionContext";

export function waitForYouTubeBroadcastLive(
  verifyBroadcast: () => Promise<YouTubeConnectionUpdateResult>,
  expectedVideoId: string,
  options?: {
    timeoutMs?: number;
    retryIntervalMs?: number;
    now?: () => number;
    sleep?: (duration: number) => Promise<void>;
  },
): Promise<YouTubeConnectionUpdateResult>;
