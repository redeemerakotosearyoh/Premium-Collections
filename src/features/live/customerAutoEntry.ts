import {
  canCustomerEnterLiveSession,
  type SharedLiveSession,
} from "./sharedLiveSessionContext.ts";

type CustomerAutoEntryOptions = {
  session: SharedLiveSession | null;
  notificationTarget?: CustomerNotificationTarget | null;
  customerId: string | null;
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
      (hasSessionId && !sessionId),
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
      session.sessionId !== target.sessionId,
  );
}

export function getCustomerAutoEntrySessionId({
  session,
  customerId,
  isCustomerRoute,
  shouldShowInstallLanding,
  isEditingCustomerName,
  sessionIsLoading,
}: CustomerAutoEntryOptions): string | null {
  if (
    !isCustomerRoute ||
    shouldShowInstallLanding ||
    !customerId ||
    isEditingCustomerName ||
    sessionIsLoading ||
    !session ||
    session.status !== "live" ||
    !session.sessionId ||
    !canCustomerEnterLiveSession(session)
  ) {
    return null;
  }

  return session.sessionId;
}

export type CustomerSessionEntryState =
  | { status: "identity" }
  | { status: "checking" }
  | { status: "reconnecting" }
  | { status: "offline" }
  | { status: "available"; sessionId: string }
  | { status: "joined"; sessionId: string }
  | { status: "ended"; sessionId: string };

export function getCustomerSessionEntryState({
  session,
  joinedSessionId,
  customerId,
  isCustomerRoute,
  shouldShowInstallLanding,
  isEditingCustomerName,
  sessionIsLoading,
  sessionError,
}: CustomerAutoEntryOptions & {
  joinedSessionId: string | null;
}): CustomerSessionEntryState {
  if (
    !isCustomerRoute ||
    shouldShowInstallLanding ||
    !customerId ||
    isEditingCustomerName
  ) {
    return { status: "identity" };
  }

  if (session?.status === "live" && session.sessionId) {
    return joinedSessionId === session.sessionId
      ? { status: "joined", sessionId: session.sessionId }
      : { status: "available", sessionId: session.sessionId };
  }
  if (session?.status === "live") {
    return { status: "reconnecting" };
  }

  if (sessionIsLoading) {
    return { status: "checking" };
  }
  if (sessionError) {
    return { status: "reconnecting" };
  }
  if (
    session?.status === "offline" &&
    joinedSessionId === session.sessionId &&
    session.sessionId &&
    session.endedAt
  ) {
    return { status: "ended", sessionId: session.sessionId };
  }
  return { status: "offline" };
}
