import { useMemo } from "react";
import { ArrowRight, Pencil, Radio } from "lucide-react";
import { PublicAccessLinks } from "../../components/PublicAccessLinks";
import { NavigationBackButton } from "../../components/RoleAwareNavigation";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import daavisOriginalPhoto from "../../assets/daavis-live-original-circular-photo.png";
import type { SharedLiveSession } from "../live/sharedLiveSessionContext";
import { CustomerPushNotifications } from "./components/CustomerPushNotifications";
import type { CustomerEntryDetails } from "./types";

type CustomerSessionHomeProps = {
  customer: CustomerEntryDetails;
  isReturning: boolean;
  session: SharedLiveSession | null;
  sessionError: string | null;
  isSessionLoading: boolean;
  videoAvailable: boolean;
  isYouTubeConnectionLoading: boolean;
  youTubeConnectionError: string | null;
  youtubeNotLive: boolean;
  youtubeUpcoming: boolean;
  youtubeEnded: boolean;
  youtubeUnavailable: boolean;
  onEditName: () => void;
  onBack: () => void;
  onNavigate: (path: string) => void;
  onJoinLive: () => void;
  showBackButton: boolean;
};

export function CustomerSessionHome({
  customer,
  isReturning,
  session,
  sessionError,
  isSessionLoading,
  videoAvailable,
  isYouTubeConnectionLoading,
  youTubeConnectionError,
  youtubeNotLive,
  youtubeUpcoming,
  youtubeEnded,
  youtubeUnavailable,
  onEditName,
  onBack,
  onJoinLive,
  showBackButton,
}: CustomerSessionHomeProps) {
  const displayName = useMemo(
    () =>
      customer.tiktokName.startsWith("@")
        ? customer.tiktokName
        : `@${customer.tiktokName}`,
    [customer.tiktokName],
  );
  const isChecking = isSessionLoading || isYouTubeConnectionLoading;
  const isUnavailable =
    Boolean(sessionError || youTubeConnectionError) ||
    (!isSessionLoading && !session);
  const isLive =
    !isChecking &&
    !isUnavailable &&
    session?.status === "live" &&
    !youtubeNotLive &&
    !youtubeUpcoming &&
    !youtubeEnded &&
    !youtubeUnavailable;
  const isOffline =
    !isChecking &&
    !isUnavailable &&
    (session?.status === "offline" ||
      youtubeNotLive ||
      youtubeUpcoming ||
      youtubeEnded ||
      youtubeUnavailable);
  const showOfflineMessage =
    isOffline &&
    !youtubeEnded &&
    !youtubeUpcoming &&
    !youtubeUnavailable;
  const isVideoAvailable =
    !isYouTubeConnectionLoading &&
    !youTubeConnectionError &&
    videoAvailable;
  const isReadyToJoin = isLive && isVideoAvailable;
  const isPreparingLiveRoom =
    !isChecking &&
    !isUnavailable &&
    session?.status === "live" &&
    !isReadyToJoin &&
    !youtubeNotLive &&
    !youtubeUpcoming &&
    !youtubeEnded &&
    !youtubeUnavailable;

  return (
    <div className="customer-session-home flex h-[100svh] min-h-[100svh] flex-col overflow-hidden bg-[#f7f6f3] text-primary">
      <header
        className={`mx-auto flex min-h-16 w-full max-w-7xl flex-none items-center gap-3 px-4 pt-3 sm:px-8 ${
          showBackButton ? "justify-between" : "justify-center"
        }`}
      >
        {showBackButton && <NavigationBackButton onBack={onBack} />}
        <div className="flex min-w-0 shrink-0 items-center gap-2">
          <span className="max-w-[10rem] truncate text-right font-heading text-sm font-bold tracking-tight sm:max-w-none sm:text-base">
            Premium Collections
          </span>
          <img
            alt=""
            className="size-10 rounded-full border border-[#d8d2c8] object-cover shadow-sm"
            decoding="async"
            height={40}
            src={daavisOriginalPhoto}
            width={40}
          />
        </div>
      </header>

      {!isReadyToJoin ? (
        <main className="mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 items-center gap-1 overflow-hidden px-3 pb-3 pt-1 sm:px-8 lg:grid-cols-[minmax(0,0.96fr)_minmax(0,1.04fr)] lg:gap-8 lg:py-4">
          <div className="order-1 mx-auto w-full max-w-[30rem] lg:max-w-[38rem]">
            <figure className="customer-offline-character h-[clamp(15rem,38svh,32rem)] w-full lg:h-[min(86svh,52rem)]">
              <img
                alt="Daavi, wearing a pink top and olive skirt, presenting the live shopping experience."
                className="h-full w-full object-contain object-bottom"
                decoding="async"
                fetchPriority="high"
                height={1152}
                src="/assets/premium-collections-offline-character.png"
                width={768}
              />
            </figure>
          </div>

          <section
            aria-labelledby="customer-offline-title"
            className="customer-offline-copy order-2 mx-auto w-full max-w-xl pb-3 pt-1 text-center lg:py-8"
          >
            <div className="customer-offline-message">
              {(isOffline || isChecking || isPreparingLiveRoom) && (
                <p
                  className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.18em] text-[#69665f]"
                  role="status"
                >
                  <span
                    aria-hidden="true"
                    className="customer-offline-status-dot size-2 rounded-full bg-[#e75493]"
                  />
                  {youtubeEnded
                    ? "YOUTUBE BROADCAST ENDED"
                    : youtubeUpcoming
                      ? "YOUTUBE BROADCAST SCHEDULED"
                      : youtubeUnavailable
                        ? "YOUTUBE VIDEO UNAVAILABLE"
                        : youtubeNotLive
                          ? "YOUTUBE NOT LIVE"
                    : isOffline
                      ? "SEARCHING FOR LIVE"
                    : isChecking
                      ? "CHECKING LIVE STATUS"
                      : "LIVE ROOM PREPARING"}
                </p>
              )}
              <h1
                className={
                  showOfflineMessage
                    ? "sr-only"
                    : "mx-auto mt-4 max-w-[12ch] font-heading text-[2.4rem] font-semibold leading-[1.06] tracking-tight sm:text-5xl"
                }
                id="customer-offline-title"
              >
                {youtubeEnded
                  ? "The YouTube broadcast has ended."
                  : youtubeUpcoming
                    ? "Daavi’s scheduled broadcast has not started yet."
                    : youtubeUnavailable
                      ? "The YouTube broadcast is unavailable."
                      : youtubeNotLive
                        ? "Daavi is not currently live."
                  : isOffline
                    ? "Daavi is not currently live."
                  : isChecking
                    ? "Checking for Daavi’s live stream."
                  : isPreparingLiveRoom
                    ? "The live room is getting ready."
                    : "Daavi’s live will appear here."}
              </h1>
              {youtubeUpcoming && (
                <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-secondary">
                  The broadcast is scheduled. Please check back when it starts.
                </p>
              )}
              {youtubeEnded && (
                <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-secondary">
                  The business owner needs to connect the current broadcast
                  before the live room can reopen.
                </p>
              )}
            </div>

            <CustomerPushNotifications variant="landing" />

            <CustomerIdentitySection
              displayName={displayName}
              isReturning={isReturning}
              onEditName={onEditName}
            />
            {showOfflineMessage && (
              <p
                aria-hidden="true"
                className="customer-offline-typewriter"
              >
                <span>Daavi is not currently live.</span>
              </p>
            )}
          </section>
        </main>
      ) : (
        <main className="mx-auto grid min-h-0 w-full max-w-6xl flex-1 place-items-center overflow-hidden px-4 py-8 sm:px-8">
          <Card
            aria-labelledby="customer-session-title"
            className="w-full min-w-0 max-w-2xl shadow-soft"
            padding="comfortable"
          >
            <Badge variant="success">SESSION ACTIVE</Badge>

            <h1
              className="mt-4 font-heading text-3xl font-semibold leading-tight tracking-tight sm:text-4xl"
              id="customer-session-title"
            >
              The Premium Collections session is active.
            </h1>
            <p className="mt-2 text-sm leading-6 text-secondary">
              The live shopping room is ready.
            </p>

            <Button className="mt-6 min-h-12 w-full" onClick={onJoinLive}>
              <Radio aria-hidden="true" size={17} />
              Join the live shopping room
              <ArrowRight aria-hidden="true" size={16} />
            </Button>

            <CustomerPushNotifications variant="landing" />

            <CustomerIdentitySection
              displayName={displayName}
              isReturning={isReturning}
              onEditName={onEditName}
            />
          </Card>
        </main>
      )}

      <footer className="flex-none border-t border-border/70 px-4 py-2 sm:px-8">
        <PublicAccessLinks className="customer-session-home__access-links" />
      </footer>
    </div>
  );
}

function CustomerIdentitySection({
  displayName,
  isReturning,
  onEditName,
}: {
  displayName: string;
  isReturning: boolean;
  onEditName: () => void;
}) {
  return (
    <section
      aria-label="Customer identity"
      className="mt-7 border-t border-[#e4dfdc] pt-5 text-center"
    >
      {!isReturning && (
        <p className="mx-auto inline-flex w-fit max-w-full rounded-full border border-[#e4dfdc] bg-white px-2 py-1 text-[0.52rem] font-semibold leading-none tracking-[0.08em] text-[#69665f]">
          YOUR TIKTOK NAME
        </p>
      )}
      <div
        className={`mx-auto ${
          isReturning ? "mt-0" : "mt-2"
        } flex w-full max-w-[21rem] flex-nowrap items-center justify-between gap-2 rounded-full border border-[#e1dadd] bg-white p-1 shadow-sm`}
      >
        <span className="min-w-0 flex-1 truncate whitespace-nowrap px-2.5 py-1.5 text-base font-semibold text-primary">
          {displayName}
        </span>
        <button
          aria-label="Edit TikTok name"
          className="inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[#f0e2e7] px-2.5 text-[0.68rem] font-semibold text-[#573b48] transition-colors hover:bg-[#e9d4dd] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/30"
          onClick={onEditName}
          type="button"
        >
          <Pencil aria-hidden="true" size={13} />
          Edit name
        </button>
      </div>
    </section>
  );
}
