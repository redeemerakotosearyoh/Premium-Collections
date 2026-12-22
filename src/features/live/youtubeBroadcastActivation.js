const defaultTimeoutMs = 60_000;
const defaultRetryIntervalMs = 5_000;
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const verificationStatuses = new Set([
  "live",
  "not_live",
  "upcoming",
  "ended",
  "unavailable",
]);
const retryableUnavailableReasons = new Set([
  "network",
  "provider-error",
  "invalid-response",
  "video-unavailable",
]);

export async function waitForYouTubeBroadcastLive(
  verifyBroadcast,
  expectedVideoId,
  {
    timeoutMs = defaultTimeoutMs,
    retryIntervalMs = defaultRetryIntervalMs,
    now = Date.now,
    sleep = (duration) =>
      new Promise((resolve) => setTimeout(resolve, duration)),
  } = {},
) {
  if (typeof verifyBroadcast !== "function") {
    throw new TypeError("A YouTube broadcast verifier is required.");
  }
  if (!videoIdPattern.test(expectedVideoId)) {
    throw new TypeError("A valid expected YouTube video ID is required.");
  }
  if (
    !Number.isFinite(timeoutMs) ||
    timeoutMs < 0 ||
    !Number.isFinite(retryIntervalMs) ||
    retryIntervalMs <= 0 ||
    typeof now !== "function" ||
    typeof sleep !== "function"
  ) {
    throw new RangeError("YouTube verification retry timing is invalid.");
  }

  const deadline = now() + timeoutMs;
  while (true) {
    const result = await verifyBroadcast();
    const status = result?.verification?.status;
    if (
      result?.connection?.videoId !== expectedVideoId ||
      !verificationStatuses.has(status)
    ) {
      throw new Error(
        "YouTube verification did not match the broadcast being published.",
      );
    }
    if (status === "live" || status === "ended") {
      return result;
    }
    if (
      status === "unavailable" &&
      !retryableUnavailableReasons.has(result.verification.reason)
    ) {
      return result;
    }

    const remaining = deadline - now();
    if (remaining <= 0) {
      return result;
    }
    await sleep(Math.min(retryIntervalMs, remaining));
  }
}
