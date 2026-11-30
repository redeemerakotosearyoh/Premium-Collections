import { createContext } from "react";

export type SharedLiveSession = {
  sessionId: string | null;
  videoId: string | null;
  status: "live" | "offline";
  startedAt: string | null;
  endedAt: string | null;
  updatedAt: string | null;
  updatedBy: "business-owner" | "developer" | null;
};

export type LiveSessionMutation = {
  session: SharedLiveSession;
  changed: boolean;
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
  startSession: (token: string | null) => Promise<LiveSessionMutation>;
  endSession: (token: string | null) => Promise<LiveSessionMutation>;
};

export const SharedLiveSessionContext =
  createContext<SharedLiveSessionContextValue | null>(null);
