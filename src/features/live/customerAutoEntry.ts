import {
  canCustomerEnterLiveSession,
  type SharedLiveSession,
} from "./sharedLiveSessionContext.ts";

type CustomerAutoEntryOptions = {
  session: SharedLiveSession | null;
  notificationTarget?: CustomerNotificationTarget | null;
  customerId: string | null;
  lastAutoJoinedSessionId: string | null;
  isCustomerRoute: boolean;
  shouldShowInstallLanding: boolean;
  isEditingCustomerName: boolean;
  sessionIsLoading: boolean;
  sessionError: string | null;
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
    pathname === "/live" ||
    (pathname.startsWith("/live/") &&
      pathname !== "/live/connect" &&
      pathname !== "/live/room");

  if (!hasSessionId && !isLiveInvitePath) {
    return null;
  }

  const videoId = pathname.match(/^\/live\/([A-Za-z0-9_-]{11})$/)?.[1] ?? null;
  const sessionId = searchParams.get("sessionId");

  return {
    sessionId,
    videoId,
    invalid:
      (pathname !== "/live" && !videoId) ||
      (hasSessionId && (!sessionId || !videoId)),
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

  if (target.invalid) {
    return true;
  }
  if (target.sessionId === null) {
    return false;
  }
  return Boolean(
    !session ||
      session.status !== "live" ||
      session.sessionId !== target.sessionId ||
      session.videoId !== target.videoId,
  );
}

export function getCustomerAutoEntrySessionId({
  session,
  notificationTarget = null,
  customerId,
  lastAutoJoinedSessionId,
  isCustomerRoute,
  shouldShowInstallLanding,
  isEditingCustomerName,
  sessionIsLoading,
  sessionError,
}: CustomerAutoEntryOptions): string | null {
  if (
    !isCustomerRoute ||
    shouldShowInstallLanding ||
    !customerId ||
    isEditingCustomerName ||
    sessionIsLoading ||
    sessionError ||
    !session ||
    session.status !== "live" ||
    !session.sessionId ||
    session.sessionId === lastAutoJoinedSessionId ||
    (notificationTarget !== null &&
      (notificationTarget.invalid ||
        (notificationTarget.sessionId !== null &&
          (notificationTarget.sessionId !== session.sessionId ||
            notificationTarget.videoId !== session.videoId)))) ||
    !canCustomerEnterLiveSession(session)
  ) {
    return null;
  }

  return session.sessionId;
}
