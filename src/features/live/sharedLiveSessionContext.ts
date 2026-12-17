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
  return Boolean(session && session.status === "live" && session.sessionId);
}

export function canCustomerEnterLiveSession(
  session: SharedLiveSession | null,
): boolean {
  return canCustomerRemainInLiveSession(session);
}

export function isSessionSnapshotAtLeastAsCurrent(
  candidate: SharedLiveSession,
  current: SharedLiveSession,
): boolean {
  if (candidate.readinessEpoch !== current.readinessEpoch) {
    return candidate.readinessEpoch > current.readinessEpoch;
  }

  if (candidate.sessionId === current.sessionId) {
    if (candidate.status !== current.status) {
      return (
        candidate.status === "offline" &&
        current.status === "live" &&
        compareSessionTimestamps(candidate.endedAt, current.startedAt) >= 0
      );
    }
    return (
      compareSessionTimestamps(candidate.updatedAt, current.updatedAt) >= 0 &&
      !(current.videoId && !candidate.videoId)
    );
  }

  const candidateLifecycleAt =
    candidate.status === "live"
      ? candidate.startedAt
      : candidate.endedAt ?? candidate.updatedAt;
  const currentLifecycleAt =
    current.status === "live"
      ? current.startedAt
      : current.endedAt ?? current.updatedAt;
  const lifecycleOrder = compareSessionTimestamps(
    candidateLifecycleAt,
    currentLifecycleAt,
  );
  if (lifecycleOrder !== 0) {
    return lifecycleOrder > 0;
  }

  if (candidate.status === "live" && current.status === "offline") {
    return compareSessionTimestamps(
      candidate.startedAt,
      current.endedAt ?? current.updatedAt,
    ) >= 0;
  }
  if (candidate.status === "offline" && current.status === "live") {
    return compareSessionTimestamps(
      candidate.endedAt ?? candidate.updatedAt,
      current.startedAt,
    ) > 0;
  }
  return compareSessionTimestamps(candidate.updatedAt, current.updatedAt) > 0;
}

function compareSessionTimestamps(
  left: string | null,
  right: string | null,
): number {
  if (left === right) {
    return 0;
  }
  if (left === null) {
    return -1;
  }
  if (right === null) {
    return 1;
  }

  const leftMilliseconds = Date.parse(left);
  const rightMilliseconds = Date.parse(right);
  if (leftMilliseconds !== rightMilliseconds) {
    return leftMilliseconds < rightMilliseconds ? -1 : 1;
  }

  const leftFraction = left.match(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/i)?.[1] ?? "";
  const rightFraction =
    right.match(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/i)?.[1] ?? "";
  const leftRemainder = Number(leftFraction.slice(3, 9).padEnd(6, "0"));
  const rightRemainder = Number(rightFraction.slice(3, 9).padEnd(6, "0"));
  return leftRemainder === rightRemainder
    ? 0
    : leftRemainder < rightRemainder
      ? -1
      : 1;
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
  youtubeBroadcastEnd?: {
    status: string;
    error?: string;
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
  endSession: (
    token: string | null,
    expectedSessionId: string | null,
  ) => Promise<LiveSessionMutation>;
  updateAppearance: (
    appearance: Pick<StreamAppearanceSettings, "saturation" | "clarity">,
    token: string | null,
  ) => Promise<LiveSessionMutation>;
};

export const SharedLiveSessionContext =
  createContext<SharedLiveSessionContextValue | null>(null);
