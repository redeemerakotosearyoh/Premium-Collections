import { createContext } from "react";

export type LiveRoomConnection = {
  videoId: string;
  status: "live" | "ended" | "unverified" | "unavailable" | "reconnecting";
  verifiedAt: string | null;
  updatedAt: string;
  updatedBy: "business-owner" | "developer";
};

export type SharedYouTubeConnectionContextValue = {
  connection: LiveRoomConnection | null;
  isLoading: boolean;
  error: string | null;
  refresh: () => Promise<LiveRoomConnection | null>;
  updateConnection: (
    videoId: string,
    token: string | null,
  ) => Promise<LiveRoomConnection>;
  disconnect: (token: string | null) => Promise<void>;
  markEnded: (token: string | null) => Promise<LiveRoomConnection>;
};

export const SharedYouTubeConnectionContext =
  createContext<SharedYouTubeConnectionContextValue | null>(null);

export function isVerifiedLiveConnection(
  connection: LiveRoomConnection | null,
): connection is LiveRoomConnection {
  return Boolean(
    connection?.status === "live" &&
      connection.verifiedAt &&
      !Number.isNaN(Date.parse(connection.verifiedAt)),
  );
}
