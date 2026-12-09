import type { LiveRoomConnection } from "./sharedYouTubeConnectionContext.ts";
import {
  canCustomerEnterLiveSession,
  type SharedLiveSession,
} from "./sharedLiveSessionContext.ts";

type CustomerAutoEntryOptions = {
  session: SharedLiveSession | null;
  connection: LiveRoomConnection | null;
  notificationTarget?: CustomerNotificationTarget | null;
  customerId: string | null;
  lastAutoJoinedSessionId: string | null;
  isCustomerRoute: boolean;
  shouldShowInstallLanding: boolean;
  isEditingCustomerName: boolean;
  sessionIsLoading: boolean;
  sessionError: string | null;
  connectionIsLoading: boolean;
  connectionError: string | null;
};

export type CustomerNotificationTarget = {
  sessionId: string | null;
  videoId: string | null;
  invalid: boolean;
};

export function getCustomerNotificationTarget(
  pathname: string,
  search: string,
): CustomerNotificationTarget | null {
  const searchParams = new URLSearchParams(search);
  const hasSessionId = searchParams.has("sessionId");
  const isLiveInvitePath =
    pathname.startsWith("/live/") &&
    pathname !== "/live/connect" &&
    pathname !== "/live/room";

  if (!hasSessionId && !isLiveInvitePath) {
    return null;
  }

  const videoId = pathname.match(/^\/live\/([A-Za-z0-9_-]{11})$/)?.[1] ?? null;
  const sessionId = searchParams.get("sessionId");

  return {
    sessionId,
    videoId,
    invalid: !videoId || (hasSessionId && !sessionId),
  };
}

export function isCustomerNotificationTargetStale(
  target: CustomerNotificationTarget | null,
  session: SharedLiveSession | null,
  sessionIsLoading: boolean,
  sessionError: string | null,
): boolean {
  if (!target || sessionIsLoading || sessionError) {
    return false;
  }

  return Boolean(
    target.invalid ||
      !session ||
      session.status !== "live" ||
      (target.sessionId !== null &&
        session.sessionId !== target.sessionId) ||
      session.videoId !== target.videoId,
  );
}

export function getCustomerAutoEntrySessionId({
  session,
  connection,
  notificationTarget = null,
  customerId,
  lastAutoJoinedSessionId,
  isCustomerRoute,
  shouldShowInstallLanding,
  isEditingCustomerName,
  sessionIsLoading,
  sessionError,
  connectionIsLoading,
  connectionError,
}: CustomerAutoEntryOptions): string | null {
  if (
    !isCustomerRoute ||
    shouldShowInstallLanding ||
    !customerId ||
    isEditingCustomerName ||
    sessionIsLoading ||
    sessionError ||
    connectionIsLoading ||
    connectionError ||
    !session ||
    session.status !== "live" ||
    !session.sessionId ||
    session.sessionId === lastAutoJoinedSessionId ||
    (notificationTarget !== null &&
      (notificationTarget.invalid ||
        (notificationTarget.sessionId !== null &&
          notificationTarget.sessionId !== session.sessionId) ||
        notificationTarget.videoId !== session.videoId)) ||
    !canCustomerEnterLiveSession(session, connection)
  ) {
    return null;
  }

  return session.sessionId;
}
