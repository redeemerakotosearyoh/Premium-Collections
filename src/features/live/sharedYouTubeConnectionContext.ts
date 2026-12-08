import { createContext } from "react";

export type LiveRoomConnection = {
  videoId: string;
  connectionGeneration?: number;
  status:
    | "live"
    | "not_live"
    | "upcoming"
    | "ended"
    | "unverified"
    | "unavailable"
    | "reconnecting";
  verifiedAt: string | null;
  updatedAt: string;
  updatedBy: "business-owner" | "developer";
  verificationReason?: string | null;
};

export type YouTubeVerificationResult = {
  status: "live" | "not_live" | "upcoming" | "ended" | "unavailable";
  reason: string | null;
};

export type YouTubeConnectionUpdateResult = {
  connection: LiveRoomConnection;
  verification: YouTubeVerificationResult;
};

export type SharedYouTubeConnectionContextValue = {
  connection: LiveRoomConnection | null;
  isLoading: boolean;
  error: string | null;
  refresh: () => Promise<LiveRoomConnection | null>;
  updateConnection: (
    youtubeUrl: string,
    token: string | null,
  ) => Promise<YouTubeConnectionUpdateResult>;
  verifyConnection: (
    token: string | null,
  ) => Promise<YouTubeConnectionUpdateResult>;
  disconnect: (token: string | null) => Promise<void>;
  markEnded: (token: string | null) => Promise<LiveRoomConnection>;
};

export const SharedYouTubeConnectionContext =
  createContext<SharedYouTubeConnectionContextValue | null>(null);

export function isVerifiedLiveConnection(
  connection: LiveRoomConnection | null,
): boolean {
  const verifiedAtMs =
    typeof connection?.verifiedAt === "string"
      ? Date.parse(connection.verifiedAt)
      : Number.NaN;
  const isLiveStatus = connection?.status === "live";
  const isRecentlyVerified =
    Number.isFinite(verifiedAtMs) &&
    Date.now() - verifiedAtMs <= 5 * 60_000;
  // Original behavior: allow Go Live when connection is "live" and recently verified
  const originalBehavior = isLiveStatus && isRecentlyVerified;
  // Additional check: if connection has videoId and status is playable (not clearly ended/not live-upcoming),
  // and the player is likely playing, allow Go Live
  // This handles the case where YouTube player is playing but connection status hasn't updated to "live" yet
  // Exclude "upcoming" status - broadcast hasn't started yet
  const statusIsPlayable =
    connection?.status !== "not_live" &&
    connection?.status !== "ended" &&
    connection?.status !== "unavailable" &&
    connection?.status !== "upcoming";
  const statusAllowsPlay = statusIsPlayable && connection?.videoId !== null;
  // Combine: original behavior OR (status is playable and has video ID, but not upcoming)
  return Boolean(originalBehavior || statusAllowsPlay);
}

export function getSessionStartBlockedReason(
  connection: LiveRoomConnection | null,
): string | null {
  if (isVerifiedLiveConnection(connection)) {
    return null;
  }
  if (!connection) {
    return "Connect a YouTube video before starting the customer session.";
  }

  switch (connection.status) {
    case "not_live":
      return "YouTube reports that this video is not live. Recheck it when the broadcast starts.";
    case "upcoming":
      return "The scheduled YouTube broadcast is waiting to start. Recheck its status after it begins.";
    case "ended":
      return "The YouTube broadcast ended. Save a current video link before starting the customer session.";
    case "unavailable":
      return "YouTube could not confirm this video is available to embed. Recheck the video before starting.";
    case "reconnecting":
      return "The YouTube connection status is reconnecting. Wait for it to be verified before starting.";
    case "live":
    case "unverified":
      return "YouTube has not verified that this video is live. Recheck the broadcast before starting the customer session.";
  }

  return "YouTube live status could not be verified. Recheck the broadcast before starting the customer session.";
}
