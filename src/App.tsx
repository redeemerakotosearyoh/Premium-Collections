import { useCallback, useEffect, useState } from "react";
import { recordPublicReturnPath } from "./components/publicReturnPath";
import { BusinessOwnerLoginPage } from "./features/business/BusinessOwnerLoginPage";
import { BusinessDashboard } from "./features/business/dashboard/BusinessDashboard";
import {
  authenticateDemoOwner,
  clearDemoSession,
  getDemoSessionToken,
  validateDemoSession,
} from "./features/business/devAuth";
import {
  clearDeveloperSession,
  getDeveloperSessionToken,
  validateDeveloperSession,
} from "./features/developer/devAdminAuth";
import { DeveloperDashboard } from "./features/developer/DeveloperDashboard";
import { getDeveloperSection } from "./features/developer/developerSections";
import { DeveloperLoginPage } from "./features/developer/DeveloperLoginPage";
import { CustomerLiveRoom } from "./features/customer/CustomerLiveRoom";
import { CustomerSessionHome } from "./features/customer/CustomerSessionHome";
import { CustomerStartupTransition } from "./features/customer/CustomerStartupTransition";
import { CustomerWelcomeScreen } from "./features/customer/CustomerWelcomeScreen";
import {
  CustomerIdentityApiError,
  fetchRecognizedCustomer,
  registerCustomer,
} from "./features/customer/customerIdentityApi";
import {
  readCustomerEntry,
  saveCustomerEntry,
} from "./features/customer/customerEntryStorage";
import { setPwaUpdateDeferred } from "./features/pwa/registerServiceWorker";
import type { CustomerEntryDetails } from "./features/customer/types";
import { InstallationGate } from "./features/pwa/InstallationGate";
import { usePwaInstall } from "./features/pwa/usePwaInstall";
import { useSharedYouTubeConnection } from "./features/live/useSharedYouTubeConnection";
import { useSharedLiveSession } from "./features/live/useSharedLiveSession";
import { LiveConnectionPage } from "./features/live/LiveConnectionPage";
import { isVerifiedLiveConnection } from "./features/live/sharedYouTubeConnectionContext";

const continueInBrowserStorageKey = "daavis-live:continue-in-browser";

export default function App() {
  const [hasContinuedInBrowser, setHasContinuedInBrowser] = useState(() => {
    try {
      return window.sessionStorage.getItem(continueInBrowserStorageKey) === "true";
    } catch (error) {
      console.warn("Could not read the browser continuation choice.", error);
      return false;
    }
  });
  const [customerIdentity, setCustomerIdentity] =
    useState<CustomerIdentityState | null>(null);
  const [isCustomerBootstrapLoading, setIsCustomerBootstrapLoading] =
    useState(true);
  const [customerIdentityNotice, setCustomerIdentityNotice] =
    useState<string | null>(null);
  const [isReturningCustomer, setIsReturningCustomer] = useState(false);
  const [isEditingCustomerName, setIsEditingCustomerName] = useState(false);
  const [joinedLiveSessionId, setJoinedLiveSessionId] = useState<string | null>(
    null,
  );
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [liveAdminRole, setLiveAdminRole] = useState<
    "business-owner" | "developer" | null
  >(null);
  const [liveAdminSessionReady, setLiveAdminSessionReady] = useState(false);
  const [connectNavigationPending, setConnectNavigationPending] =
    useState(false);
  const [developerAccess, setDeveloperAccess] = useState<
    "checking" | "allowed"
  >("checking");
  const [developerSessionExpiresAt, setDeveloperSessionExpiresAt] =
    useState<number | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(() => {
    const notice = new URLSearchParams(window.location.search).get("notice");
    if (notice === "session-expired") {
      return "Your demo session is missing or has expired. Please sign in again.";
    }
    if (notice === "backend-unavailable") {
      return "We couldn't verify your demo session. Check that the local backend is running, then sign in again.";
    }
    return null;
  });
  const pwa = usePwaInstall();
  const sharedYouTube = useSharedYouTubeConnection();
  const refreshSharedYouTube = sharedYouTube.refresh;
  const liveSession = useSharedLiveSession();
  const isLiveConnectRoute = pathname === "/live/connect";
  const isLiveRoomRoute = pathname === "/live/room";
  const isAdminLiveRoute = isLiveConnectRoute || isLiveRoomRoute;

  const navigate = useCallback((path: string, replace = false) => {
    const destination = new URL(path, window.location.origin);
    if (isDeveloperDashboardPath(destination.pathname)) {
      setDeveloperAccess("checking");
    }

    if (replace) {
      window.history.replaceState(null, "", destination);
    } else {
      window.history.pushState(null, "", destination);
    }

    setPathname(window.location.pathname);
  }, []);

  const routeAdminToLive = useCallback(
    async (role: "business-owner" | "developer") => {
      setConnectNavigationPending(false);
      setLiveAdminRole(role);
      setLiveAdminSessionReady(false);
      const connection = await refreshSharedYouTube();
      setLiveAdminSessionReady(true);
      navigate(getAdminLiveDestination(connection, null), true);
    },
    [navigate, refreshSharedYouTube],
  );

  useEffect(() => {
    const handlePopState = () => {
      if (isDeveloperDashboardPath(window.location.pathname)) {
        setDeveloperAccess("checking");
      }
      setPathname(window.location.pathname);
    };
    window.addEventListener("popstate", handlePopState);

    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (!isAdminLiveRoute || liveAdminRole) {
      return;
    }

    let active = true;
    const ownerToken = getDemoSessionToken();
    const developerToken = getDeveloperSessionToken();
    const loginFallback = ownerToken
      ? "/business/login"
      : developerToken
        ? "/developer/login"
        : "/";

    if (!ownerToken && !developerToken) {
      window.location.replace(loginFallback);
      return;
    }

    const verifyExistingAdmin = async () => {
      const [ownerResult, developerResult] = await Promise.allSettled([
        ownerToken ? validateDemoSession() : Promise.resolve(false),
        developerToken
          ? validateDeveloperSession()
          : Promise.resolve(null),
      ]);
      if (!active) {
        return;
      }

      if (ownerResult.status === "rejected") {
        console.error("Could not verify the Business Owner session.", ownerResult.reason);
      }
      if (developerResult.status === "rejected") {
        console.error("Could not verify the Developer session.", developerResult.reason);
      }

      const ownerAllowed =
        ownerResult.status === "fulfilled" && ownerResult.value === true;
      const developerExpiresAt =
        developerResult.status === "fulfilled"
          ? developerResult.value
          : null;
      const role = ownerAllowed
        ? "business-owner"
        : developerExpiresAt
          ? "developer"
          : null;

      if (!role) {
        setLiveAdminSessionReady(false);
        navigate(loginFallback, true);
        return;
      }
      if (role === "developer") {
        setDeveloperSessionExpiresAt(developerExpiresAt);
      }
      setLiveAdminRole(role);
      await routeAdminToLive(role);
    };

    void verifyExistingAdmin();
    return () => {
      active = false;
    };
  }, [isAdminLiveRoute, liveAdminRole, navigate, routeAdminToLive]);

  useEffect(() => {
    if (
      !isAdminLiveRoute ||
      !liveAdminRole ||
      !liveAdminSessionReady ||
      sharedYouTube.isLoading
    ) {
      return;
    }

    const destination = getAdminLiveDestination(
      sharedYouTube.connection,
      sharedYouTube.error,
    );
    if (
      isLiveConnectRoute &&
      destination === "/live/room" &&
      connectNavigationPending
    ) {
      return;
    }
    if (pathname !== destination) {
      window.location.replace(destination);
    }
  }, [
    isAdminLiveRoute,
    isLiveConnectRoute,
    connectNavigationPending,
    liveAdminRole,
    liveAdminSessionReady,
    navigate,
    pathname,
    sharedYouTube.connection,
    sharedYouTube.error,
    sharedYouTube.isLoading,
  ]);

  const isBusinessRoute =
    pathname === "/business" || pathname.startsWith("/business/");
  const isBusinessLogin = pathname === "/business/login";
  const isBusinessDashboardRoute =
    pathname === "/business/dashboard" ||
    pathname.startsWith("/business/dashboard/");
  const isDeveloperLogin = pathname === "/developer/login";
  const isDeveloperRoot = pathname === "/developer";
  const isDeveloperDashboardRoute = isDeveloperDashboardPath(pathname);
  const isDeveloperRoute =
    isDeveloperLogin || isDeveloperRoot || isDeveloperDashboardRoute;
  const isCustomerRoute =
    !isBusinessRoute && !isDeveloperRoute && !isAdminLiveRoute;
  const liveVideoId = isVerifiedLiveConnection(sharedYouTube.connection)
    ? sharedYouTube.connection.videoId
    : null;
  const customerHasActiveLive = Boolean(
    joinedLiveSessionId &&
      !liveSession.isLoading &&
      !liveSession.error &&
      !sharedYouTube.isLoading &&
      !sharedYouTube.error &&
      liveSession.session?.sessionId === joinedLiveSessionId &&
      liveSession.session?.status === "live" &&
      liveSession.session.videoId === liveVideoId &&
      liveVideoId,
  );

  useEffect(() => {
    if (!isCustomerRoute) {
      return;
    }

    let active = true;

    const initializeCustomer = async () => {
      const localEntry = readCustomerEntry();
      const localDetails = localEntry.ok ? localEntry.details : null;
      let nextIdentity: CustomerIdentityState | null = localDetails
        ? { details: localDetails, customerId: null }
        : null;
      let nextNotice = localEntry.ok ? null : localEntry.message;
      let returning = Boolean(localDetails);

      try {
        const recognized = await fetchRecognizedCustomer();

        if (recognized) {
          const details = { tiktokName: recognized.tiktokName };
          nextIdentity = {
            details,
            customerId: recognized.id,
          };
          returning = true;
          const cacheResult = saveCustomerEntry(details);
          nextNotice = cacheResult.ok
            ? null
            : "Your name is recognized by the database, but could not be cached in this browser.";
        } else if (localDetails) {
          nextNotice =
            "This saved TikTok name is stored on this device only. Edit and save it to add database-backed recognition.";
        }
      } catch (error) {
        nextNotice = getCustomerIdentityNotice(error);
      }

      if (!active) {
        return;
      }
      setCustomerIdentity(nextIdentity);
      setCustomerIdentityNotice(nextNotice);
      setIsReturningCustomer(returning);
      setIsCustomerBootstrapLoading(false);
    };

    void initializeCustomer();
    return () => {
      active = false;
    };
  }, [isCustomerRoute]);

  useEffect(() => {
    setPwaUpdateDeferred("customer-live-room", customerHasActiveLive);
    return () => setPwaUpdateDeferred("customer-live-room", false);
  }, [customerHasActiveLive]);

  // Remember the public page the user is on so login pages can navigate back
  // to it. Only public customer paths are recorded, never dashboard routes.
  useEffect(() => {
    if (isCustomerRoute) {
      recordPublicReturnPath(pathname);
    }
  }, [isCustomerRoute, pathname]);

  const handleBusinessAuthenticated = useCallback(() => {
    setLoginNotice(null);
    void routeAdminToLive("business-owner");
  }, [routeAdminToLive]);

  useEffect(() => {
    if (
      isBusinessRoute &&
      !isBusinessLogin &&
      !isBusinessDashboardRoute
    ) {
      window.location.replace("/business/login");
    }
  }, [isBusinessDashboardRoute, isBusinessLogin, isBusinessRoute]);

  useEffect(() => {
    if (!isBusinessDashboardRoute) {
      return;
    }

    let active = true;

    const checkSession = async () => {
      try {
        const isValid = await validateDemoSession();
        if (!active) {
          return;
        }

        if (isValid) {
          await routeAdminToLive("business-owner");
          return;
        }

        clearDemoSession();
        window.location.replace("/business/login?notice=session-expired");
      } catch (error) {
        if (!active) {
          return;
        }

        console.error("Could not verify the business demo session.", error);
        clearDemoSession();
        window.location.replace("/business/login?notice=backend-unavailable");
      }
    };

    void checkSession();
    return () => {
      active = false;
    };
  }, [isBusinessDashboardRoute, pathname, routeAdminToLive]);

  useEffect(() => {
    if (isDeveloperRoot) {
      window.location.replace("/developer/login");
    }
  }, [isDeveloperRoot]);

  useEffect(() => {
    if (!isDeveloperLogin) {
      return;
    }

    let active = true;
    const redirectExistingSession = async () => {
      try {
        const expiresAt = await validateDeveloperSession();
        if (!active || !expiresAt) {
          return;
        }

        setDeveloperSessionExpiresAt(expiresAt);
        await routeAdminToLive("developer");
      } catch (error) {
        if (active) {
          console.error(
            "Could not verify the existing Developer session.",
            error,
          );
        }
      }
    };

    void redirectExistingSession();
    return () => {
      active = false;
    };
  }, [isDeveloperLogin, routeAdminToLive]);

  useEffect(() => {
    if (!isDeveloperDashboardRoute) {
      return;
    }

    let active = true;
    const checkSession = async () => {
      try {
        const expiresAt = await validateDeveloperSession();
        if (!active) {
          return;
        }
        if (expiresAt) {
          setDeveloperSessionExpiresAt(expiresAt);
          setDeveloperAccess("allowed");
          return;
        }
        clearDeveloperSession();
        window.location.replace("/developer/login?notice=session-expired");
      } catch (error) {
        if (!active) {
          return;
        }
        console.error("Could not verify the Developer session.", error);
        clearDeveloperSession();
        window.location.replace("/developer/login?notice=backend-unavailable");
      }
    };

    void checkSession();
    return () => {
      active = false;
    };
  }, [isDeveloperDashboardRoute, pathname]);

  const handleBusinessLogout = useCallback(() => {
    clearDemoSession();
    setLoginNotice(null);
    setLiveAdminRole(null);
    setLiveAdminSessionReady(false);
    navigate("/business/login", true);
  }, [navigate]);

  const handleDeveloperLogin = useCallback(async () => {
    try {
      const expiresAt = await validateDeveloperSession();
      if (!expiresAt) {
        navigate("/developer/login?notice=session-expired", true);
        return;
      }
      setDeveloperSessionExpiresAt(expiresAt);
      await routeAdminToLive("developer");
    } catch (error) {
      console.error("Could not verify the Developer session after login.", error);
      navigate("/developer/login?notice=backend-unavailable", true);
    }
  }, [navigate, routeAdminToLive]);

  const handleDeveloperLogout = useCallback(() => {
    clearDeveloperSession();
    setDeveloperSessionExpiresAt(null);
    setLiveAdminRole(null);
    setLiveAdminSessionReady(false);
    navigate("/developer/login", true);
  }, [navigate]);

  const handleContinueInBrowser = useCallback(() => {
    try {
      window.sessionStorage.setItem(continueInBrowserStorageKey, "true");
    } catch (error) {
      console.warn("Could not remember the browser continuation choice.", error);
    }
    setHasContinuedInBrowser(true);
  }, []);

  const handleBackToInstall = useCallback(() => {
    try {
      window.sessionStorage.removeItem(continueInBrowserStorageKey);
    } catch (error) {
      console.warn("Could not clear the browser continuation choice.", error);
    }
    setHasContinuedInBrowser(false);
  }, []);

  const handleCustomerContinue = useCallback(
    async (details: CustomerEntryDetails) => {
      const localSave = saveCustomerEntry(details);
      try {
        const recognized = await registerCustomer(details.tiktokName);
        setCustomerIdentity({
          details: { tiktokName: recognized.tiktokName },
          customerId: recognized.id,
        });
        setCustomerIdentityNotice(
          localSave.ok
            ? null
            : "Your name is stored in the database, but could not be cached in this browser.",
        );
      } catch (error) {
        if (!localSave.ok) {
          throw new Error(localSave.message, { cause: error });
        }
        setCustomerIdentity({
          details,
          customerId: null,
        });
        setCustomerIdentityNotice(getCustomerIdentityNotice(error));
      }

      setIsReturningCustomer(Boolean(customerIdentity || isEditingCustomerName));
      setIsEditingCustomerName(false);
      setJoinedLiveSessionId(null);
    },
    [customerIdentity, isEditingCustomerName],
  );

  const developerLoginNotice = (() => {
    const notice = new URLSearchParams(window.location.search).get("notice");
    if (notice === "session-expired") {
      return "Your Developer session is missing or has expired. Sign in again.";
    }
    if (notice === "backend-unavailable") {
      return "The Developer session could not be verified. Check the backend, then sign in again.";
    }
    return undefined;
  })();

  if (isDeveloperLogin) {
    return (
      <DeveloperLoginPage
        notice={developerLoginNotice}
        onAuthenticated={handleDeveloperLogin}
      />
    );
  }

  if (isBusinessLogin) {
    return (
      <BusinessOwnerLoginPage
        authenticate={import.meta.env.DEV ? authenticateDemoOwner : undefined}
        notice={loginNotice ?? undefined}
        onAuthenticated={handleBusinessAuthenticated}
      />
    );
  }

  if (isAdminLiveRoute) {
    if (
      !liveAdminRole ||
      !liveAdminSessionReady ||
      sharedYouTube.isLoading
    ) {
      return <LiveAdminLoading />;
    }

    const destination = getAdminLiveDestination(
      sharedYouTube.connection,
      sharedYouTube.error,
    );
    if (
      pathname !== destination &&
      !(isLiveConnectRoute && connectNavigationPending)
    ) {
      return <LiveAdminLoading />;
    }

    if (isLiveConnectRoute) {
      return (
        <LiveConnectionPage
          role={liveAdminRole}
          token={
            liveAdminRole === "business-owner"
              ? getDemoSessionToken()
              : getDeveloperSessionToken()
          }
          onLogout={
            liveAdminRole === "business-owner"
              ? handleBusinessLogout
              : handleDeveloperLogout
          }
          onConnectFlowStart={() => {
            setConnectNavigationPending(true);
          }}
          onConnectFlowFailed={() => {
            setConnectNavigationPending(false);
          }}
          onConnected={() => {
            setConnectNavigationPending(false);
            navigate("/live/room", true);
          }}
        />
      );
    }

    if (liveAdminRole === "business-owner") {
      return <BusinessDashboard onLogout={handleBusinessLogout} />;
    }
    if (developerSessionExpiresAt) {
      return (
        <DeveloperDashboard
          onLogout={handleDeveloperLogout}
          onNavigate={navigate}
          section="live-operations"
          sessionExpiresAt={developerSessionExpiresAt}
        />
      );
    }
    return <LiveAdminLoading />;
  }

  if (isBusinessDashboardRoute) {
    return <LiveAdminLoading />;
  }

  if (isBusinessRoute) {
    return null;
  }

  if (
    isDeveloperDashboardRoute &&
    developerAccess === "allowed" &&
    developerSessionExpiresAt
  ) {
    return (
      <DeveloperDashboard
        onLogout={handleDeveloperLogout}
        onNavigate={navigate}
        section={getDeveloperSection(pathname)}
        sessionExpiresAt={developerSessionExpiresAt}
      />
    );
  }

  if (isDeveloperRoute) {
    return null;
  }

  const customerInterface = !pwa.isInstalled && !hasContinuedInBrowser ? (
    <InstallationGate
      onContinueInBrowser={handleContinueInBrowser}
      pwa={pwa}
    />
  ) : customerIdentity && customerHasActiveLive ? (
    <CustomerLiveRoom
      customer={customerIdentity.details}
      customerId={customerIdentity.customerId}
      onExit={() => setJoinedLiveSessionId(null)}
      videoId={liveVideoId}
    />
  ) : customerIdentity && !isEditingCustomerName ? (
    <CustomerSessionHome
      customer={customerIdentity.details}
      identityNotice={customerIdentityNotice}
      isReturning={isReturningCustomer}
      isSessionLoading={liveSession.isLoading}
      onEditName={() => setIsEditingCustomerName(true)}
      onJoinLive={() => {
        const currentSession = liveSession.session;
        if (currentSession?.status === "live" && currentSession.sessionId) {
          setJoinedLiveSessionId(currentSession.sessionId);
        }
      }}
      onRetryStatus={() => {
        void liveSession.refresh();
        void sharedYouTube.refresh();
      }}
      session={liveSession.session}
      sessionError={liveSession.error}
      isYouTubeConnectionLoading={sharedYouTube.isLoading}
      youTubeConnectionError={sharedYouTube.error}
      videoAvailable={Boolean(liveVideoId)}
    />
  ) : (
    <CustomerWelcomeScreen
      initialName={customerIdentity?.details.tiktokName}
      notice={customerIdentityNotice}
      onBackToInstall={pwa.isInstalled ? undefined : handleBackToInstall}
      onContinue={handleCustomerContinue}
    />
  );

  return (
    <CustomerStartupTransition
      ready={
        !isCustomerBootstrapLoading &&
        !liveSession.isLoading &&
        !sharedYouTube.isLoading
      }
    >
      <>
        {customerInterface}
        <ConnectionNotice status={pwa.connectionStatus} />
      </>
    </CustomerStartupTransition>
  );
}

type CustomerIdentityState = {
  details: CustomerEntryDetails;
  customerId: string | null;
};

function getCustomerIdentityNotice(error: unknown): string {
  if (
    error instanceof CustomerIdentityApiError &&
    error.kind === "not-configured"
  ) {
    return "Permanent customer recognition is not configured yet. Your TikTok name is saved on this device only.";
  }
  return "Customer recognition is unavailable. Your TikTok name is saved on this device only.";
}

function getAdminLiveDestination(
  connection: ReturnType<typeof useSharedYouTubeConnection>["connection"],
  error: string | null,
): "/live/connect" | "/live/room" {
  return !error && isVerifiedLiveConnection(connection)
    ? "/live/room"
    : "/live/connect";
}

function LiveAdminLoading() {
  return (
    <main
      aria-live="polite"
      className="grid min-h-[100svh] place-items-center bg-canvas px-4 text-secondary"
    >
      <p className="flex items-center gap-3 text-sm" role="status">
        <span
          aria-hidden="true"
          className="size-4 animate-spin rounded-full border-2 border-charcoal/20 border-t-charcoal"
        />
        Checking your session and shared YouTube connection…
      </p>
    </main>
  );
}

function isDeveloperDashboardPath(pathname: string): boolean {
  return (
    pathname === "/developer/dashboard" ||
    pathname.startsWith("/developer/dashboard/")
  );
}

function ConnectionNotice({
  status,
}: {
  status: "online" | "offline" | "reconnected";
}) {
  if (status === "online") {
    return null;
  }

  return (
    <div
      aria-live="polite"
      className="fixed inset-x-3 top-3 z-50 mx-auto max-w-md rounded-control border border-border bg-white px-4 py-3 text-center text-sm font-medium text-primary shadow-soft"
      role="status"
    >
      {status === "offline"
        ? "You’re offline. Live video and comments need an internet connection."
        : "Connection restored."}
    </div>
  );
}
