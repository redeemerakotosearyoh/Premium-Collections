import { createContext } from "react";

export type StreamAppearanceSettings = {
  saturation: number;
  clarity: number;
  updatedAt: string | null;
  updatedBy: "business-owner" | "developer" | null;
};

export const DEFAULT_STREAM_APPEARANCE: StreamAppearanceSettings = {
  saturation: 100,
  clarity: 100,
  updatedAt: null,
  updatedBy: null,
};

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
  appearance: StreamAppearanceSettings;
};

export function canCustomerRemainInLiveSession(
  session: SharedLiveSession | null,
): boolean {
  if (
    !session ||
    session.status !== "live" ||
    !session.sessionId ||
    !session.videoId
  ) {
    return false;
  }
  return true;
}

export function canCustomerEnterLiveSession(
  session: SharedLiveSession | null,
): boolean {
  return Boolean(
    session &&
    session.status === "live" &&
    session.sessionId &&
    session.videoId &&
    session.playbackReady &&
    ["playing", "buffering", "paused", "ready"].includes(
      session.playbackStatus,
    ) &&
    session.entryVerification === "youtube-confirmed",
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
  setCustomerWaitingForLive: (waiting: boolean) => void;
  refresh: () => Promise<void>;
  startSession: (
    token: string | null,
  ) => Promise<LiveSessionMutation>;
  endSession: (token: string | null) => Promise<LiveSessionMutation>;
  updateAppearance: (
    appearance: Pick<StreamAppearanceSettings, "saturation" | "clarity">,
    token: string | null,
  ) => Promise<LiveSessionMutation>;
};

export const SharedLiveSessionContext =
  createContext<SharedLiveSessionContextValue | null>(null);
