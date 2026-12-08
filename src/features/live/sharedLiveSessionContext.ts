import { createContext } from "react";
import type { LiveRoomConnection } from "./sharedYouTubeConnectionContext.ts";

export type SharedLiveSession = {
  sessionId: string | null;
  videoId: string | null;
  status: "live" | "offline";
  readinessEpoch: number;
  entryVerification: "youtube-confirmed" | null;
  playbackStatus:
    | "unknown"
    | "checking"
    | "ready"
    | "playing"
    | "paused"
    | "buffering"
    | "ended"
    | "unavailable"
    | "error";
  playbackReady: boolean;
  startedAt: string | null;
  endedAt: string | null;
  updatedAt: string | null;
  updatedBy: "business-owner" | "developer" | null;
};

export function canCustomerRemainInLiveSession(
  session: SharedLiveSession | null,
  connection: LiveRoomConnection | null,
): boolean {
  if (
    !session ||
    session.status !== "live" ||
    !session.sessionId ||
    !session.videoId ||
    connection?.videoId !== session.videoId
  ) {
    return false;
  }
  return true;
}

export function canCustomerEnterLiveSession(
  session: SharedLiveSession | null,
  connection: LiveRoomConnection | null,
): boolean {
  return Boolean(
    session &&
    connection?.status === "live" &&
    typeof connection.verifiedAt === "string" &&
    !Number.isNaN(Date.parse(connection.verifiedAt)) &&
    Date.now() - Date.parse(connection.verifiedAt) <= 5 * 60_000 &&
    session.playbackReady &&
    session.playbackStatus === "playing" &&
    session.entryVerification === "youtube-confirmed" &&
      canCustomerRemainInLiveSession(session, connection),
  );
}

export type LiveSessionMutation = {
  session: SharedLiveSession;
  changed: boolean;
  verification?: "youtube-confirmed";
  notifications?: {
    status: string;
    sent?: number;
    failed?: number;
    removedExpired?: number;
    subscribed?: number;
    duplicate?: boolean;
  };
};

export type SharedLiveSessionContextValue = {
  session: SharedLiveSession | null;
  isLoading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  startSession: (
    token: string | null,
  ) => Promise<LiveSessionMutation>;
  endSession: (token: string | null) => Promise<LiveSessionMutation>;
};

export const SharedLiveSessionContext =
  createContext<SharedLiveSessionContextValue | null>(null);
