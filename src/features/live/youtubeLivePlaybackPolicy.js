export const youtubeLivePlaybackPolicy = Object.freeze({
  autoplay: 1,
  controls: 0,
  disablekb: 1,
  fs: 0,
  mute: 1,
  playsinline: 1,
  rel: 0,
  readinessHeartbeatMs: 20_000,
  syncIntervalMs: 60_000,
  driftThresholdSeconds: 45,
  safetyOffsetSeconds: 6,
  seekCooldownMs: 120_000,
  maxSeekAttempts: 1,
  playRetryDelayMs: 1_000,
  maxPlayAttempts: 3,
  bufferingRecoveryDelayMs: 30_000,
  bufferingRecoveryCooldownMs: 30_000,
  maxBufferingRecoveryAttempts: 3,
});

export function isRetryableYouTubePlayerState(state, playerStates) {
  return (
    state === playerStates.UNSTARTED ||
    state === playerStates.PAUSED ||
    state === playerStates.CUED
  );
}

export function getLiveEdgeEstimate(currentTime, duration) {
  if (
    !Number.isFinite(currentTime) ||
    !Number.isFinite(duration) ||
    currentTime < 0 ||
    duration <= 0 ||
    currentTime > duration
  ) {
    return null;
  }

  const driftSeconds = duration - currentTime;
  return {
    driftSeconds,
    isBehind: driftSeconds >= youtubeLivePlaybackPolicy.driftThresholdSeconds,
    targetSeconds: Math.max(
      0,
      duration - youtubeLivePlaybackPolicy.safetyOffsetSeconds,
    ),
  };
}

export function shouldShowInitialPlaybackOverlay(status) {
  return status === "checking" || status === "ready";
}

export function shouldShowBufferingRecoveryStatus(status) {
  return status === "buffering";
}

export function getBufferingRecoveryDelayMs(
  attempts,
  bufferingDurationMs,
  timeSinceLastRecoveryMs,
) {
  if (attempts >= youtubeLivePlaybackPolicy.maxBufferingRecoveryAttempts) {
    return null;
  }

  const delayUntilRecovery =
    youtubeLivePlaybackPolicy.bufferingRecoveryDelayMs - bufferingDurationMs;
  const delayUntilCooldownEnds =
    timeSinceLastRecoveryMs === null
      ? 0
      : youtubeLivePlaybackPolicy.bufferingRecoveryCooldownMs -
        timeSinceLastRecoveryMs;
  return Math.max(0, delayUntilRecovery, delayUntilCooldownEnds);
}
