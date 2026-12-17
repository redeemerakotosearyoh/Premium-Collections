import {
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { recordPublicReturnPath } from "./components/publicReturnPath";
import { NavigationBackButton } from "./components/RoleAwareNavigation";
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
import { getDeveloperSection } from "./features/developer/developerSections";
import {
  CustomerLiveSearchTransition,
  CustomerStartupTransition,
} from "./features/customer/CustomerStartupTransition";
import { CustomerSessionHome } from "./features/customer/CustomerSessionHome";
import { CustomerWelcomeScreen } from "./features/customer/CustomerWelcomeScreen";
import {
  fetchRecognizedCustomer,
  registerCustomer,
} from "./features/customer/customerIdentityApi";
import {
  readCustomerEntry,
  saveCustomerEntry,
} from "./features/customer/customerEntryStorage";
import { setPwaUpdateDeferred } from "./features/pwa/registerServiceWorker";
import type { CustomerEntryDetails } from "./features/customer/types";
import { PwaInstallBanner } from "./features/pwa/PwaInstallBanner";
import {
  hasContinuedFromInstallLanding as readInstallLandingPreference,
  rememberInstallLandingContinuation,
  resetInstallLandingContinuation,
} from "./features/pwa/installLandingStorage";
import { usePwaInstall } from "./features/pwa/usePwaInstall";
import { useSharedYouTubeConnection } from "./features/live/useSharedYouTubeConnection";
import { useSharedLiveSession } from "./features/live/useSharedLiveSession";
import {
  getCustomerSessionEntryState,
  getCustomerNotificationTarget,
  isCustomerNotificationTargetStale,
} from "./features/live/customerAutoEntry";
import { canCustomerEnterLiveSession } from "./features/live/sharedLiveSessionContext";

const BusinessOwnerLoginPage = lazy(() =>
  import("./features/business/BusinessOwnerLoginPage").then((module) => ({
    default: module.BusinessOwnerLoginPage,
  })),
);
const BusinessAccessPage = lazy(() =>
  import("./features/business/BusinessAccessPage").then((module) => ({
    default: module.BusinessAccessPage,
  })),
);
const BusinessDashboard = lazy(() =>
  import("./features/business/dashboard/BusinessDashboard").then((module) => ({
    default: module.BusinessDashboard,
  })),
);
const DeveloperDashboard = lazy(() =>
  import("./features/developer/DeveloperDashboard").then((module) => ({
    default: module.DeveloperDashboard,
  })),
);
const DeveloperLoginPage = lazy(() =>
  import("./features/developer/DeveloperLoginPage").then((module) => ({
    default: module.DeveloperLoginPage,
  })),
);
const CustomerLiveRoom = lazy(() =>
  import("./features/customer/CustomerLiveRoom").then((module) => ({
    default: module.CustomerLiveRoom,
  })),
);
const CustomerInstallLandingPage = lazy(() =>
  import("./features/customer/CustomerInstallLandingPage").then((module) => ({
    default: module.CustomerInstallLandingPage,
  })),
);
const LiveConnectionPage = lazy(() =>
  import("./features/live/LiveConnectionPage").then((module) => ({
    default: module.LiveConnectionPage,
  })),
);

async function recordDashboardLogout(token: string | null): Promise<void> {
  if (!token) {
    return;
  }

  const response = await fetch("/api/dashboard/logout", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(`Dashboard logout audit failed with status ${response.status}.`);
  }
}

export default function App() {
  const [customerIdentity, setCustomerIdentity] =
    useState<CustomerIdentityState | null>(null);
  const [
    hasContinuedFromInstallLanding,
    setHasContinuedFromInstallLanding,
  ] = useState(readInstallLandingPreference);
  const [installLandingAttempted, setInstallLandingAttempted] = useState(false);
  const [isCustomerBootstrapLoading, setIsCustomerBootstrapLoading] =
    useState(true);
  const [customerIdentityNotice, setCustomerIdentityNotice] =
    useState<string | null>(null);
  const [savedCustomerEntry] = useState(readCustomerEntry);
  const [isEditingCustomerName, setIsEditingCustomerName] = useState(false);
  const [isSearchingForLive, setIsSearchingForLive] = useState(false);
  const [joinedLiveSessionId, setJoinedLiveSessionId] = useState<string | null>(
    null,
  );
  const leaveCustomerLiveRoom = useCallback(
    () => setJoinedLiveSessionId(null),
    [],
  );
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [routeSearch, setRouteSearch] = useState(() => window.location.search);
  const routeHistory = useRef<string[]>([getCurrentRoute()]);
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
  const setCustomerWaitingForLive = liveSession.setCustomerWaitingForLive;
  const refreshLiveSession = liveSession.refresh;
  const isLiveConnectRoute = pathname === "/live/connect";
  const isLiveRoomRoute = pathname === "/live/room";
  const isAdminLiveRoute = isLiveConnectRoute || isLiveRoomRoute;
  const isAdminLiveRoomRoute = Boolean(liveAdminRole) && isLiveRoomRoute;

  const navigate = useCallback((path: string, replace = false) => {
    const destination = new URL(path, window.location.origin);
    const destinationRoute = getRouteKey(destination);
    if (destinationRoute !== getCurrentRoute()) {
      setJoinedLiveSessionId(null);
    }
    setConnectNavigationPending(destination.pathname === "/live/connect");
    if (
      isDeveloperDashboardPath(destination.pathname) &&
      developerAccess !== "allowed"
    ) {
      setDeveloperAccess("checking");
    }

    if (replace) {
      window.history.replaceState(null, "", destination);
      routeHistory.current[routeHistory.current.length - 1] = destinationRoute;
    } else {
      window.history.pushState(null, "", destination);
      routeHistory.current.push(destinationRoute);
    }

    setPathname(window.location.pathname);
    setRouteSearch(window.location.search);
  }, [developerAccess]);

  const handleBack = useCallback(
    (fallback = "/") => {
      if (joinedLiveSessionId) {
        setJoinedLiveSessionId(null);
        return;
      }
      if (routeHistory.current.length > 1) {
        window.history.back();
        return;
      }
      navigate(fallback, true);
    },
    [joinedLiveSessionId, navigate],
  );

  const routeAdminToLive = useCallback(
    async (
      role: "business-owner" | "developer",
      destinationMode: "dashboard" | "live" | "connect" | "room" = "dashboard",
      loadingDeadline?: number,
    ) => {
      setLiveAdminRole(role);
      setLiveAdminSessionReady(false);
      let connection: Awaited<ReturnType<typeof refreshSharedYouTube>> = null;
      const initialization = Promise.all([
        refreshSharedYouTube(),
        refreshLiveSession(),
      ]).then(([nextConnection]) => {
        connection = nextConnection;
      });
      if (loadingDeadline === undefined) {
        await initialization;
      } else {
        let timeoutId: number | undefined;
        await Promise.race([
          initialization,
          new Promise<void>((resolve) => {
            timeoutId = window.setTimeout(
              resolve,
              Math.max(0, loadingDeadline - Date.now()),
            );
          }),
        ]);
        if (timeoutId !== undefined) {
          window.clearTimeout(timeoutId);
        }
      }
      setLiveAdminSessionReady(true);
      const destination =
        role === "developer" && destinationMode === "dashboard"
          ? "/developer/dashboard/overview"
          : destinationMode === "connect"
            ? role === "developer"
              ? "/live/connect?role=developer"
              : "/live/connect?role=business-owner"
            : destinationMode === "room"
              ? role === "business-owner" &&
                new URLSearchParams(window.location.search).get("preview") ===
                  "youtube"
                ? "/live/room?preview=youtube"
                : "/live/room"
              : role === "business-owner"
                ? "/live/room"
                : getAdminLiveDestination(connection, null);
      setConnectNavigationPending(
        new URL(destination, window.location.origin).pathname ===
          "/live/connect",
      );
      navigate(destination, true);
    },
    [navigate, refreshLiveSession, refreshSharedYouTube],
  );

  useEffect(() => {
    const handlePopState = () => {
      setJoinedLiveSessionId(null);
      const currentRoute = getCurrentRoute();
      const previousIndex = routeHistory.current.lastIndexOf(currentRoute);
      if (previousIndex >= 0) {
        routeHistory.current = routeHistory.current.slice(0, previousIndex + 1);
      } else {
        routeHistory.current.push(currentRoute);
      }
      setConnectNavigationPending(
        window.location.pathname === "/live/connect",
      );
      if (
        isDeveloperDashboardPath(window.location.pathname) &&
        developerAccess !== "allowed"
      ) {
        setDeveloperAccess("checking");
      }
      setPathname(window.location.pathname);
      setRouteSearch(window.location.search);
    };
    window.addEventListener("popstate", handlePopState);

    return () => window.removeEventListener("popstate", handlePopState);
  }, [developerAccess, navigate]);

  useEffect(() => {
    if (!isAdminLiveRoute || liveAdminRole) {
      return;
    }

    let active = true;
    const ownerToken = getDemoSessionToken();
    const developerToken = getDeveloperSessionToken();
    const requestedRole = new URLSearchParams(window.location.search).get("role");
    const loginFallback =
      requestedRole === "developer"
        ? "/developer/login"
        : requestedRole === "business-owner"
          ? "/business/login"
          : ownerToken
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
      const role =
        requestedRole === "developer"
          ? developerExpiresAt
            ? "developer"
            : null
          : requestedRole === "business-owner"
            ? ownerAllowed
              ? "business-owner"
              : null
            : ownerAllowed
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
      const destinationMode =
        pathname === "/live/room"
          ? "room"
          : pathname === "/live/connect" &&
              (connectNavigationPending || requestedRole === role)
            ? "connect"
            : "live";
      await routeAdminToLive(role, destinationMode);
    };

    void verifyExistingAdmin();
    return () => {
      active = false;
    };
  }, [
    connectNavigationPending,
    isAdminLiveRoute,
    liveAdminRole,
    navigate,
    pathname,
    routeAdminToLive,
  ]);

  useEffect(() => {
    if (
      !isAdminLiveRoute ||
      !liveAdminRole ||
      !liveAdminSessionReady ||
      sharedYouTube.isLoading
    ) {
      return;
    }

    if (isLiveConnectRoute) {
      return;
    }

    const destination = getAdminLiveDestination(
      sharedYouTube.connection,
      sharedYouTube.error,
    );
    if (pathname !== destination) {
      if (!isAdminLiveRoomRoute) {
        window.location.replace(destination);
      }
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
    isAdminLiveRoomRoute,
  ]);

  const isBusinessRoute =
    pathname === "/business" || pathname.startsWith("/business/");
  const isBusinessAccess = pathname === "/business/access";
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
    !isBusinessRoute &&
    !isDeveloperRoute &&
    !isAdminLiveRoute;
  const customerNotificationTarget = useMemo(
    () => getCustomerNotificationTarget(pathname, routeSearch),
    [pathname, routeSearch],
  );
  const shouldShowInstallLanding =
    isCustomerRoute &&
    (!pwa.isInstalled || installLandingAttempted) &&
    !hasContinuedFromInstallLanding &&
    (customerNotificationTarget !== null ||
      (pathname === "/" &&
        (!savedCustomerEntry.ok || !savedCustomerEntry.details)));
  const currentLiveSession = liveSession.session;
  const customerSessionEntryState = getCustomerSessionEntryState({
    session: currentLiveSession,
    joinedSessionId: joinedLiveSessionId,
    customerId: customerIdentity?.customerId ?? null,
    isCustomerRoute,
    shouldShowInstallLanding,
    isEditingCustomerName,
    sessionIsLoading: liveSession.isLoading,
    sessionError: liveSession.error,
  });
  const customerHasActiveSession = customerSessionEntryState.status === "joined";
  const customerSessionHasEnded = customerSessionEntryState.status === "ended";
  const customerIsInLiveRoom =
    customerHasActiveSession || customerSessionHasEnded;
  const customerInvitationSessionId =
    customerSessionEntryState.status === "available"
      ? customerSessionEntryState.sessionId
      : null;
  const isCustomerWaitingForLive = Boolean(
    isCustomerRoute && !shouldShowInstallLanding,
  );
  const browserThemeColor = shouldShowInstallLanding
    ? "#e4b721"
    : customerIsInLiveRoom || isAdminLiveRoomRoute
      ? "#050505"
      : "#fafaf9";
  const customerNotificationIsStale = isCustomerNotificationTargetStale(
    customerNotificationTarget,
    currentLiveSession,
    liveSession.isLoading,
    liveSession.error,
  );
  useEffect(() => {
    const themeColor = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (themeColor) {
      themeColor.content = browserThemeColor;
    }
  }, [browserThemeColor]);

  useEffect(() => {
    if (!isCustomerRoute || shouldShowInstallLanding) {
      return;
    }

    let active = true;

    const initializeCustomer = async () => {
      const localEntry = savedCustomerEntry;
      let nextIdentity: CustomerIdentityState | null = null;
      let nextNotice = localEntry.ok ? null : localEntry.message;
      let recognized: Awaited<ReturnType<typeof fetchRecognizedCustomer>> =
        null;
      let identityLookupFailed = false;

      try {
        recognized = await fetchRecognizedCustomer();
      } catch (error) {
        console.warn("Could not retrieve recognized customer identity.", error);
        identityLookupFailed = true;
      }

      if (recognized) {
        const details = { tiktokName: recognized.tiktokName };
        nextIdentity = {
          details,
          customerId: recognized.id,
        };
        const cacheResult = saveCustomerEntry(details);
        nextNotice = cacheResult.ok
          ? null
          : "Your name is recognized by the database, but could not be cached in this browser.";
      } else if (localEntry.ok && localEntry.details) {
        try {
          const restored = await registerCustomer(
            localEntry.details.tiktokName,
          );
          nextIdentity = {
            details: { tiktokName: restored.tiktokName },
            customerId: restored.id,
          };
          nextNotice = null;
        } catch (registrationError) {
          console.warn(
            "Could not restore the saved customer identity.",
            registrationError,
          );
          nextNotice =
            "Your saved TikTok name is ready, but customer access could not be restored. Check your connection and continue again.";
        }
      } else if (identityLookupFailed) {
        nextNotice =
          "Customer identity could not be verified with the backend. Your saved TikTok name is still on this device; please try again.";
      }

      if (!active) {
        return;
      }
      setCustomerIdentity(nextIdentity);
      setCustomerIdentityNotice(nextNotice);
      setIsCustomerBootstrapLoading(false);
    };

    void initializeCustomer();
    return () => {
      active = false;
    };
  }, [isCustomerRoute, savedCustomerEntry, shouldShowInstallLanding]);

  useEffect(() => {
    setPwaUpdateDeferred("customer-live-room", customerIsInLiveRoom);
    return () => setPwaUpdateDeferred("customer-live-room", false);
  }, [customerIsInLiveRoom]);

  useEffect(() => {
    setCustomerWaitingForLive(isCustomerWaitingForLive);
    return () => setCustomerWaitingForLive(false);
  }, [isCustomerWaitingForLive, setCustomerWaitingForLive]);

  // Remember the public page the user is on so login pages can navigate back
  // to it. Only public customer paths are recorded, never dashboard routes.
  useEffect(() => {
    if (isCustomerRoute) {
      recordPublicReturnPath(pathname);
    }
  }, [isCustomerRoute, pathname]);

  const handleBusinessAuthenticated = useCallback(async (loadingDeadline: number) => {
    setLoginNotice(null);
    await routeAdminToLive("business-owner", "room", loadingDeadline);
  }, [routeAdminToLive]);

  const handlePreLiveStudioClose = useCallback(() => {
    setLiveAdminRole(null);
    setLiveAdminSessionReady(false);
    setConnectNavigationPending(false);
    navigate("/business/login", true);
  }, [navigate]);

  useEffect(() => {
    if (pathname === "/customer/live-preview") {
      window.location.replace("/");
      return;
    }
    if (
      isBusinessRoute &&
      !isBusinessAccess &&
      !isBusinessLogin &&
      !isBusinessDashboardRoute
    ) {
      window.location.replace("/business/login");
    }
  }, [
    isBusinessDashboardRoute,
    isBusinessAccess,
    isBusinessLogin,
    isBusinessRoute,
    pathname,
  ]);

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
          await routeAdminToLive("business-owner", "room");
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
    if (
      !isDeveloperLogin ||
      new URLSearchParams(window.location.search).get("from") ===
        "live-connect"
    ) {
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

  const handleBusinessLogout = useCallback(async () => {
    try {
      await recordDashboardLogout(getDemoSessionToken());
    } catch (error) {
      console.error("Could not record the business-owner logout.", error);
    }
    clearDemoSession();
    setLoginNotice(null);
    setLiveAdminRole(null);
    setLiveAdminSessionReady(false);
    navigate("/business/access", true);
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

  const handleDeveloperLogout = useCallback(async () => {
    try {
      await recordDashboardLogout(getDeveloperSessionToken());
    } catch (error) {
      console.error("Could not record the Developer logout.", error);
    }
    clearDeveloperSession();
    setDeveloperSessionExpiresAt(null);
    setLiveAdminRole(null);
    setLiveAdminSessionReady(false);
    navigate("/developer/login", true);
  }, [navigate]);

  const handleCustomerContinue = useCallback(
    async (details: CustomerEntryDetails) => {
      setIsSearchingForLive(true);

      try {
        const localSave = saveCustomerEntry(details);
        let nextIdentity: CustomerIdentityState;
        let nextNotice: string | null;

        try {
          const recognized = await registerCustomer(details.tiktokName);
          nextIdentity = {
            details: { tiktokName: recognized.tiktokName },
            customerId: recognized.id,
          };
          nextNotice = localSave.ok
            ? null
            : "Your name is stored in the database, but could not be cached in this browser.";
        } catch (error) {
          console.warn(
            "Could not register customer identity.",
            error,
          );
          throw new Error(
            localSave.ok
              ? "Your name is saved on this device, but viewer registration is temporarily unavailable. Please try again."
              : `${localSave.message} Viewer registration is temporarily unavailable. Please try again.`,
            { cause: error },
          );
        }

        setCustomerIdentity(nextIdentity);
        setCustomerIdentityNotice(nextNotice);
        setIsEditingCustomerName(false);
        setJoinedLiveSessionId(null);
      } finally {
        setIsSearchingForLive(false);
      }
    },
    [],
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
        onBack={() => handleBack("/")}
        onNavigate={navigate}
      />
    );
  }

  if (isBusinessAccess) {
    return (
      <BusinessAccessPage
        onBack={() => handleBack("/")}
        onContinue={() => navigate("/business/login")}
      />
    );
  }

  if (isBusinessLogin) {
    return (
      <BusinessOwnerLoginPage
        authenticate={authenticateDemoOwner}
        notice={loginNotice ?? undefined}
        onAuthenticated={handleBusinessAuthenticated}
        onBack={() => handleBack("/business/access")}
      />
    );
  }

  if (isAdminLiveRoute) {
    if (
      !liveAdminRole ||
      !liveAdminSessionReady ||
      sharedYouTube.isLoading
    ) {
      return (
        <LiveAdminLoading
          onBack={() => handleBack("/")}
          onNavigate={navigate}
        />
      );
    }

    const destination = getAdminLiveDestination(
      sharedYouTube.connection,
      sharedYouTube.error,
    );
    if (
      pathname !== destination &&
      !isLiveConnectRoute &&
      !isAdminLiveRoomRoute
    ) {
      return (
        <LiveAdminLoading
          onBack={() => handleBack("/")}
          onNavigate={navigate}
        />
      );
    }

    if (isLiveConnectRoute) {
      return (
        <LiveConnectionPage
          dashboardRole={liveAdminRole}
          token={
            liveAdminRole === "business-owner"
              ? getDemoSessionToken()
              : getDeveloperSessionToken()
          }
          onBack={() =>
            window.location.replace(
              liveAdminRole === "business-owner"
                ? "/business/login"
                : "/developer/login?from=live-connect",
            )
          }
          onNavigate={navigate}
          onConnectFlowStart={() => {
            setConnectNavigationPending(true);
          }}
          onConnectFlowSettled={() => {
            setConnectNavigationPending(false);
          }}
          onConnected={(videoId) => {
            setConnectNavigationPending(false);
            navigate(
              liveAdminRole === "business-owner" && videoId
                ? "/live/room?preview=youtube"
                : "/live/room",
              true,
            );
          }}
        />
      );
    }

    if (liveAdminRole === "business-owner") {
      return (
        <BusinessDashboard
          onLogout={handleBusinessLogout}
          onBack={() => handleBack("/")}
          onClosePreLive={handlePreLiveStudioClose}
        />
      );
    }
    if (developerSessionExpiresAt) {
      return (
        <DeveloperDashboard
          onLogout={handleDeveloperLogout}
          onNavigate={navigate}
          onBack={() => handleBack("/")}
          section="live-operations"
          sessionExpiresAt={developerSessionExpiresAt}
        />
      );
    }
    return (
      <LiveAdminLoading
        onBack={() => handleBack("/")}
        onNavigate={navigate}
      />
    );
  }

  if (isBusinessDashboardRoute) {
    return (
      <LiveAdminLoading
        onBack={() => handleBack("/")}
        onNavigate={navigate}
      />
    );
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
        onBack={() => handleBack("/")}
        section={getDeveloperSection(pathname)}
        sessionExpiresAt={developerSessionExpiresAt}
      />
    );
  }

  if (isDeveloperRoute) {
    return (
      <LiveAdminLoading
        onBack={() => handleBack("/")}
        onNavigate={navigate}
      />
    );
  }

  if (shouldShowInstallLanding) {
    return (
      <CustomerInstallLandingPage
        continueHref={`${pathname}${routeSearch}`}
        isLiveInvitation={customerNotificationTarget !== null}
        onInstallAttemptStarted={() => setInstallLandingAttempted(true)}
        onContinue={() => {
          rememberInstallLandingContinuation();
          setInstallLandingAttempted(false);
          setHasContinuedFromInstallLanding(true);
        }}
        pwa={pwa}
      />
    );
  }

  const customerInterface =
    customerIdentity?.customerId && customerIsInLiveRoom ? (
    <CustomerLiveRoom
      customer={customerIdentity.details}
      customerId={customerIdentity.customerId}
      onExit={leaveCustomerLiveRoom}
      onNavigate={navigate}
      showBackButton={!pwa.isStandalone}
      sessionEnded={customerSessionHasEnded}
      videoId={
        customerSessionHasEnded ? null : currentLiveSession?.videoId ?? null
      }
    />
  ) : customerIdentity?.customerId && !isEditingCustomerName ? (
    <CustomerSessionHome
      customer={customerIdentity.details}
      isLiveInvitationReady={Boolean(customerInvitationSessionId)}
      notificationNotice={
        customerNotificationIsStale
          ? customerInvitationSessionId
            ? "This invitation was for an earlier session. Join the current live below."
            : "This live invitation is no longer current. Stay here to see when the next session is ready."
          : customerSessionEntryState.status === "reconnecting"
            ? liveSession.error
            : null
      }
      waitingState={
        customerSessionEntryState.status === "checking"
          ? "checking"
          : customerSessionEntryState.status === "reconnecting"
            ? "reconnecting"
            : "offline"
      }
      onRetryLive={() => {
        void refreshLiveSession();
      }}
      onJoinLive={() => {
        const sessionId = customerInvitationSessionId;
        if (
          !sessionId ||
          currentLiveSession?.sessionId !== sessionId ||
          !canCustomerEnterLiveSession(currentLiveSession)
        ) {
          void refreshLiveSession().catch((error: unknown) => {
            console.error(
                "Could not refresh the customer live invitation.",
                error instanceof Error ? error.name : "UnknownError",
            );
          });
          return;
        }
        setJoinedLiveSessionId(sessionId);
      }}
      onEditName={() => setIsEditingCustomerName(true)}
      onBack={() => setIsEditingCustomerName(true)}
    />
  ) : (
    <CustomerWelcomeScreen
      initialName={
        customerIdentity?.details.tiktokName ??
        (savedCustomerEntry.ok
          ? savedCustomerEntry.details?.tiktokName
          : undefined)
      }
      focusNameInput={Boolean(
        customerIdentity?.customerId && isEditingCustomerName,
      )}
      notice={customerIdentityNotice}
      onContinue={handleCustomerContinue}
      onBack={() => {
        resetInstallLandingContinuation();
        setHasContinuedFromInstallLanding(false);
      }}
      onNavigate={navigate}
      showBackButton={!pwa.isStandalone && !pwa.isInstalled}
    />
  );

  return (
    <CustomerStartupTransition
      ready={
        !isCustomerBootstrapLoading &&
        !liveSession.isLoading
      }
    >
      <>
        <PwaInstallBanner pwa={pwa} />
        {customerInterface}
        <ConnectionNotice status={pwa.connectionStatus} />
        {isSearchingForLive && <CustomerLiveSearchTransition />}
      </>
    </CustomerStartupTransition>
  );
}

type CustomerIdentityState = {
  details: CustomerEntryDetails;
  customerId: string | null;
};

function getAdminLiveDestination(
  connection: ReturnType<typeof useSharedYouTubeConnection>["connection"],
  error: string | null,
): "/live/connect" | "/live/room" {
  const reusableConnection =
    connection !== null &&
    connection.status !== "not_live" &&
    connection.status !== "ended";
  return !error && reusableConnection
    ? "/live/room"
    : "/live/connect";
}

function getCurrentRoute(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function getRouteKey(location: URL): string {
  return `${location.pathname}${location.search}${location.hash}`;
}

function LiveAdminLoading({
  onBack,
}: {
  onBack: () => void;
  onNavigate: (path: string) => void;
}) {
  return (
    <div className="min-h-[100svh] bg-canvas">
      <header className="flex min-h-16 items-center justify-between border-b border-border bg-white px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <NavigationBackButton onBack={onBack} />
          <p className="font-heading text-sm font-bold tracking-tight">
            Premium Collections
          </p>
        </div>
      </header>
      <main
        aria-live="polite"
        className="grid min-h-[calc(100svh-4rem)] place-items-center px-4 text-secondary"
      >
        <p className="flex items-center gap-3 text-sm" role="status">
          <span
            aria-hidden="true"
            className="size-4 animate-spin rounded-full border-2 border-charcoal/20 border-t-charcoal"
          />
          Checking your session and shared YouTube connection...
        </p>
      </main>
    </div>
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
