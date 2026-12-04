const youtubeVideosEndpoint = "https://www.googleapis.com/youtube/v3/videos";

export function createYouTubeLiveVerifier({
  apiKey,
  fetchImpl = fetch,
  timeoutMs = 5_000,
} = {}) {
  return async function verifyYouTubeLive(videoId) {
    if (!apiKey?.trim()) {
      return { status: "unavailable", reason: "not-configured" };
    }

    const url = new URL(youtubeVideosEndpoint);
    url.searchParams.set("part", "snippet,liveStreamingDetails,status");
    url.searchParams.set("id", videoId);
    url.searchParams.set("key", apiKey);

    let response;
    try {
      response = await fetchImpl(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (
        error instanceof TypeError ||
        error?.name === "AbortError" ||
        error?.name === "TimeoutError"
      ) {
        return { status: "unavailable", reason: "network" };
      }
      throw error;
    }

    if (!response.ok) {
      return {
        status: "unavailable",
        reason: await getProviderErrorReason(response),
      };
    }

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      if (error instanceof SyntaxError) {
        return { status: "unavailable", reason: "invalid-response" };
      }
      throw error;
    }

    if (!Array.isArray(payload?.items) || payload.items.length === 0) {
      return { status: "unavailable", reason: "video-unavailable" };
    }
    const video = payload.items[0];
    if (video?.status?.embeddable === false) {
      return { status: "unavailable", reason: "not-embeddable" };
    }
    const broadcastStatus = video?.snippet?.liveBroadcastContent;
    if (video?.liveStreamingDetails?.actualEndTime) {
      return { status: "ended" };
    }
    if (broadcastStatus === "live") {
      return { status: "live" };
    }
    if (broadcastStatus === "upcoming") {
      return { status: "upcoming" };
    }
    if (broadcastStatus === "none") {
      return { status: "not_live" };
    }
    return { status: "unavailable", reason: "invalid-response" };
  };
}

async function getProviderErrorReason(response) {
  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    return response.status === 403 ? "provider-rejected" : "provider-error";
  }

  const providerReason = payload?.error?.errors?.find(
    (entry) => typeof entry?.reason === "string",
  )?.reason;
  if (
    providerReason === "quotaExceeded" ||
    providerReason === "dailyLimitExceeded" ||
    providerReason === "rateLimitExceeded"
  ) {
    return "quota-exceeded";
  }
  if (providerReason === "accessNotConfigured") {
    return "api-not-enabled";
  }
  if (providerReason === "keyInvalid") {
    return "invalid-api-key";
  }

  return response.status === 403 ? "provider-rejected" : "provider-error";
}
