import { useMemo } from "react";
import { Pencil } from "lucide-react";
import { PublicAccessLinks } from "../../components/PublicAccessLinks";
import { NavigationBackButton } from "../../components/RoleAwareNavigation";
import daavisOriginalPhoto from "../../assets/daavis-live-original-circular-photo.webp";
import tiktokLogo from "../../assets/tiktok-logo.svg";
import { CustomerPushNotifications } from "./components/CustomerPushNotifications";
import type { CustomerEntryDetails } from "./types";

type CustomerSessionHomeProps = {
  customer: CustomerEntryDetails;
  isLiveVideoUnavailable?: boolean;
  notificationNotice?: string | null;
  waitingState?: "searching" | "preparing" | "connecting" | "reconnecting" | "ended";
  isLiveInvitationReady?: boolean;
  onEditName: () => void;
  onRetryLive?: () => void;
  onJoinLive?: () => void;
  onBack: () => void;
};

export function CustomerSessionHome({
  customer,
  isLiveVideoUnavailable = false,
  notificationNotice = null,
  waitingState = "searching",
  isLiveInvitationReady = false,
  onEditName,
  onRetryLive,
  onJoinLive,
  onBack,
}: CustomerSessionHomeProps) {
  const displayName = useMemo(
    () =>
      customer.tiktokName.startsWith("@")
        ? customer.tiktokName
        : `@${customer.tiktokName}`,
    [customer.tiktokName],
  );

  return (
    <div className="customer-session-home flex h-[100svh] min-h-[100svh] flex-col overflow-hidden bg-[#f7f6f3] text-primary">
      <header
        className="relative mx-auto flex min-h-16 w-full max-w-7xl flex-none items-center justify-between gap-3 px-4 pt-3 sm:px-8"
      >
        <NavigationBackButton
          backLabel="Back to welcome"
          onBack={onBack}
        />
        <span className="customer-session-home__brand absolute left-1/2 max-w-[calc(100%-10rem)] -translate-x-1/2 text-center font-heading text-sm font-bold tracking-tight text-[#573b48] sm:max-w-none sm:text-base">
          <span
            aria-hidden="true"
            className="customer-session-home__brand-glow"
          />
          <span className="customer-session-home__brand-text">
            Premium Collections
          </span>
        </span>
        <img
          alt=""
          className="ml-auto size-10 rounded-full border border-[#d8d2c8] object-cover shadow-sm"
          decoding="async"
          height={40}
          src={daavisOriginalPhoto}
          width={40}
        />
      </header>

      <main className="mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 items-center gap-1 overflow-x-hidden overflow-y-auto px-3 pb-3 pt-1 sm:px-8 lg:grid-cols-[minmax(0,0.96fr)_minmax(0,1.04fr)] lg:gap-8 lg:py-4">
        <div className="order-1 mx-auto w-full max-w-[30rem] lg:max-w-[38rem]">
          <figure className="customer-offline-character h-[clamp(11rem,36svh,29rem)] w-full lg:h-[min(86svh,52rem)]">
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
            <p
              className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.18em] text-[#69665f]"
              role="status"
            >
              <span
                aria-hidden="true"
                className={`customer-offline-status-indicator${isLiveInvitationReady ? " customer-offline-status-indicator--live" : ""}`}
              />
              <span className="customer-offline-searching-label">
                {isLiveInvitationReady ? (
                  <span className="customer-offline-searching-label__text">
                    LIVE NOW
                  </span>
                ) : (
                  <>
                    <span className="customer-offline-searching-label__text customer-offline-searching-label__text--typing">
                      {waitingState === "preparing"
                        ? "OWNER PREPARING"
                        : waitingState === "connecting"
                          ? "CONNECTING TO LIVE…"
                          : waitingState === "reconnecting"
                            ? "RECONNECTING"
                            : waitingState === "ended"
                              ? "LIVE ENDED"
                              : "NOT LIVE"}
                    </span>
                    <span
                      aria-hidden="true"
                      className="customer-offline-searching-label__cursor customer-offline-searching-label__cursor--typing"
                    />
                  </>
                )}
              </span>
            </p>
            <h1
              className="mx-auto mt-4 max-w-[12ch] font-heading text-[2.4rem] font-semibold leading-[1.06] tracking-tight sm:text-5xl"
              id="customer-offline-title"
            >
              {isLiveInvitationReady
                ? "Daavi is live now."
                : waitingState === "connecting"
                  ? "Connecting to Daavi’s live stream."
                  : waitingState === "preparing"
                    ? "Daavi is getting ready to go live."
                    : waitingState === "reconnecting"
                      ? "Reconnecting to Daavi’s live stream."
                      : waitingState === "ended"
                        ? "This live session has ended."
                        : "Daavi is not currently live."}
            </h1>
            {isLiveInvitationReady ? (
              <div className="mx-auto mt-4 grid max-w-lg gap-3">
                <p className="text-sm leading-6 text-[#69665f]">
                  The verified live stream is ready. Tap below to join Daavi in
                  the live room.
                </p>
                <button
                  className="customer-live-join-button inline-flex min-h-14 w-full items-center justify-center rounded-full bg-[#B8E65C] px-6 py-3 text-sm font-black tracking-[0.12em] text-[#171717] shadow-[0_8px_24px_rgba(80,100,35,0.2)] transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#573b48]/25 disabled:cursor-wait disabled:opacity-70"
                  onClick={onJoinLive}
                  type="button"
                >
                  JOIN LIVE
                </button>
              </div>
            ) : isLiveVideoUnavailable || waitingState === "reconnecting" ? (
              <div
                className="mx-auto mt-3 grid max-w-lg gap-3 rounded-control border border-[#e1dadd] bg-white/80 px-4 py-3 text-sm leading-5 text-[#573b48]"
                role="status"
              >
                <p>
                  {waitingState === "reconnecting"
                    ? "The live stream needs another connection check. Retry to refresh its verified playback status."
                    : "The live stream is getting ready. Stay here while Premium Collections verifies playback."}
                </p>
                {onRetryLive && (
                  <button
                    className="mx-auto inline-flex min-h-10 items-center justify-center rounded-full border border-[#573b48]/20 px-4 text-xs font-bold tracking-[0.08em] text-[#573b48] transition-colors hover:bg-[#f0e2e7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#573b48]/30"
                    onClick={onRetryLive}
                    type="button"
                  >
                    CHECK CONNECTION
                  </button>
                )}
              </div>
            ) : null}
            {notificationNotice && (
              <p
                className="mx-auto mt-3 max-w-lg rounded-control border border-[#e1dadd] bg-white/80 px-4 py-3 text-sm leading-5 text-[#573b48]"
                role="status"
              >
                {notificationNotice}
              </p>
            )}
          </div>

          <CustomerIdentitySection
            displayName={displayName}
            onEditName={onEditName}
          />

          <CustomerPushNotifications variant="landing" />
        </section>
      </main>

      <footer className="flex-none border-t border-border/70 px-4 py-2 sm:px-8">
        <PublicAccessLinks className="customer-session-home__access-links" />
      </footer>
    </div>
  );
}

function CustomerIdentitySection({
  displayName,
  onEditName,
}: {
  displayName: string;
  onEditName: () => void;
}) {
  return (
    <section
      aria-label="Customer identity"
      className="mt-5 pt-4 text-center"
    >
      <div className="customer-session-home__identity-strip mx-auto flex w-full max-w-[21rem] flex-nowrap items-center justify-between gap-2 rounded-full border border-[#e1dadd] bg-white p-1 shadow-sm">
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5">
          <img
            alt="TikTok"
            className="size-5 shrink-0"
            decoding="async"
            height={20}
            src={tiktokLogo}
            width={20}
          />
          <span className="min-w-0 flex-1 truncate whitespace-nowrap text-base font-semibold text-primary">
            {displayName}
          </span>
        </div>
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
