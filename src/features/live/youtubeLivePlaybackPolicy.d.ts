export const youtubeLivePlaybackPolicy: Readonly<{
  autoplay: 1;
  controls: 0;
  disablekb: 1;
  fs: 0;
  mute: 1;
  playsinline: 1;
  rel: 0;
  readinessHeartbeatMs: number;
  syncIntervalMs: number;
  driftThresholdSeconds: number;
  safetyOffsetSeconds: number;
  seekCooldownMs: number;
  maxSeekAttempts: number;
  playRetryDelayMs: number;
  maxPlayAttempts: number;
  bufferingRecoveryDelayMs: number;
  bufferingRecoveryCooldownMs: number;
  maxBufferingRecoveryAttempts: number;
}>;

export function isRetryableYouTubePlayerState(
  state: number,
  playerStates: Readonly<{
    UNSTARTED: number;
    PAUSED: number;
    CUED: number;
  }>,
): boolean;

export function getLiveEdgeEstimate(
  currentTime: number,
  duration: number,
): {
  driftSeconds: number;
  isBehind: boolean;
  targetSeconds: number;
} | null;

export function shouldShowInitialPlaybackOverlay(status: string): boolean;

export function shouldShowBufferingRecoveryStatus(status: string): boolean;

export function getBufferingRecoveryDelayMs(
  attempts: number,
  bufferingDurationMs: number,
  timeSinceLastRecoveryMs: number | null,
): number | null;
