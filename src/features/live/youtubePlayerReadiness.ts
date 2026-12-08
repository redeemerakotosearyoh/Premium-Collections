import type { YouTubePlaybackState } from "./youtubePlayback";

import { normalizeUserFacingError } from "../../shared/userFacingError.js";

export async function reportYouTubePlayerReadiness(
  token: string | null,
  videoId: string | null,
  connectionGeneration: number | null,
  readinessEpoch: number | null,
  state: YouTubePlaybackState,
  playerInstanceId: string,
  sequence: number,
): Promise<void> {
  if (!token) {
    throw new Error("Your dashboard session is missing. Sign in again.");
  }
  if (!videoId) {
    throw new Error("No YouTube video is connected to this dashboard.");
  }
  if (
    !Number.isSafeInteger(connectionGeneration) ||
    connectionGeneration === null ||
    connectionGeneration < 1
  ) {
    throw new Error("The YouTube connection generation is invalid.");
  }
  if (
    !Number.isSafeInteger(readinessEpoch) ||
    readinessEpoch === null ||
    readinessEpoch < 1
  ) {
    throw new Error("The YouTube readiness epoch is invalid.");
  }

  const response = await fetch("/api/live/youtube/player-readiness", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      videoId,
      connectionGeneration,
      readinessEpoch,
      status: state.status,
      playerInstanceId,
      sequence,
    }),
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The shared YouTube readiness service returned an invalid response.");
  }
  if (!response.ok) {
    throw new Error(readApiError(payload, response.status));
  }
}

function readApiError(payload: unknown, status: number): string {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof payload.error === "string"
  ) {
    return normalizeUserFacingError(
      { message: payload.error, status },
      "The YouTube playback status could not be shared.",
    );
  }
  return "The YouTube playback status could not be shared.";
}
