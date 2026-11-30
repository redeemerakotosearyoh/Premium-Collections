import { useState } from "react";
import { Info, LogOut } from "lucide-react";
import { PublicAccessLinks } from "../../components/PublicAccessLinks";
import { Button } from "../../components/ui/Button";
import { useVisualViewport } from "../../hooks/useVisualViewport";
import { CustomerCommentsPanel } from "./components/CustomerCommentsPanel";
import { CustomerPushNotifications } from "./components/CustomerPushNotifications";
import { LiveShareButton } from "./components/LiveShareButton";
import type { LiveVideoOverlayMessage } from "./components/LiveVideoOverlay";
import { LiveVideoPlaceholder } from "./components/LiveVideoPlaceholder";
import {
  REACTION_OPTIONS,
  type CustomerEntryDetails,
  type ReactionEmoji,
} from "./types";
import { useSharedLiveOperations } from "../live/useSharedLiveOperations";
import { useSharedLiveSession } from "../live/useSharedLiveSession";
import { INITIAL_YOUTUBE_PLAYBACK } from "../live/youtubePlayback";

type CustomerLiveRoomProps = {
  customer: CustomerEntryDetails;
  customerId: string | null;
  onExit: () => void;
  videoId: string | null;
  overlays?: readonly LiveVideoOverlayMessage[];
};

export function CustomerLiveRoom({
  customer,
  customerId,
  onExit,
  videoId,
  overlays = [],
}: CustomerLiveRoomProps) {
  useVisualViewport();
  const [isShopInfoOpen, setIsShopInfoOpen] = useState(false);
  const [playback, setPlayback] = useState(INITIAL_YOUTUBE_PLAYBACK);

  const operations = useSharedLiveOperations();
  const liveSession = useSharedLiveSession();
  const canUseCustomerEngagement = Boolean(
    !liveSession.isLoading &&
      !liveSession.error &&
      liveSession.session?.status === "live" &&
      playback.status === "playing",
  );
  const customerEngagementStatus = liveSession.isLoading
    ? "Checking the shared Daavi's Live app session. Customer comments are paused."
    : liveSession.error || !liveSession.session
      ? "The shared Daavi's Live app-session status is unavailable. Customer comments are paused."
      : liveSession.session.status !== "live"
        ? "The Daavi's Live app session is offline. Customer comments are paused."
        : `${playback.message} Customer comments are paused until video playback is available.`;
  const comments = (operations.snapshot?.messages ?? []).map((message) => ({
    id: message.id,
    tiktokName: message.authorName,
    message: message.message,
    createdAt: Date.parse(message.createdAt),
    isOwn: Boolean(customerId && message.customerId === customerId),
  }));
  const reactions = (operations.snapshot?.reactions ?? []).flatMap((reaction) =>
    isReactionEmoji(reaction.emoji)
      ? [
          {
            id: reaction.id,
            tiktokName: reaction.authorName,
            emoji: reaction.emoji,
            createdAt: Date.parse(reaction.createdAt),
            isOwn: Boolean(customerId && reaction.customerId === customerId),
          },
        ]
      : [],
  );
  const sharedOverlays = [
    ...(operations.snapshot?.announcements ?? [])
      .filter(
        (announcement) =>
          announcement.isActive &&
          announcement.isPinned &&
          announcement.overlayEnabled,
      )
      .map((announcement) => ({
        id: `announcement-${announcement.id}`,
        message: announcement.message,
        position: announcement.overlayPosition,
      })),
    ...(operations.snapshot?.session.status === "live"
      ? (operations.snapshot.sessionOverlays ?? [])
          .filter(
            (overlay) =>
              overlay.isActive &&
              overlay.isPinned,
          )
          .map((overlay) => ({
            id: `session-${overlay.id}`,
            message: overlay.message,
            position: overlay.position,
          }))
      : []),
  ];
  const addComment = async (message: string) => {
    await operations.sendMessage(message, customer.tiktokName);
    return true;
  };
  const addReaction = (emoji: ReactionEmoji) =>
    operations.sendReaction(emoji, customer.tiktokName).then(() => undefined);

  return (
    <div className="customer-live-room bg-charcoal text-white">
      <header className="customer-live-header relative z-30 bg-charcoal/90">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-3 sm:px-6 sm:py-4 lg:px-8">
          <div className="min-w-0">
            <p className="font-heading text-sm font-bold tracking-[0.16em] text-white sm:text-base">
              DAAVI&apos;S LIVE
            </p>
            <p className="mt-0.5 text-xs text-white/70">Daavi&apos;s Live seller</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <LiveShareButton videoId={videoId} />
            <button
              aria-expanded={isShopInfoOpen}
              aria-label="View pinned announcements and business information"
              className="inline-flex min-h-10 items-center gap-2 rounded-control border border-white/20 bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              onClick={() => setIsShopInfoOpen((open) => !open)}
              type="button"
            >
              <Info aria-hidden="true" size={16} />
              <span className="hidden sm:inline">Shop info</span>
            </button>
            <CustomerPushNotifications />
            <Button
              aria-label="Exit live room"
              className="border-white/20 bg-white/10 px-3 text-white hover:bg-white/20"
              onClick={onExit}
              variant="secondary"
            >
              <LogOut aria-hidden="true" size={16} strokeWidth={1.8} />
              <span className="hidden sm:inline">Exit room</span>
              <span className="sm:hidden">Exit</span>
            </Button>
          </div>
        </div>
        {isShopInfoOpen && (
          <section
            aria-label="Pinned announcements and business information"
            className="absolute right-3 top-full mt-1 max-h-[70svh] w-[min(92vw,24rem)] overflow-y-auto rounded-card border border-white/15 bg-charcoal/95 p-4 text-white shadow-soft backdrop-blur"
          >
            {operations.error ? (
              <p className="text-sm leading-5 text-white/75" role="status">
                Shop information is temporarily unavailable.
              </p>
            ) : (
              <>
                <h2 className="font-heading text-sm font-semibold">Pinned announcements</h2>
                {operations.snapshot?.announcements.filter(
                  (announcement) => announcement.isPinned,
                ).length ? (
                  <ul className="mt-3 grid gap-3">
                    {operations.snapshot.announcements
                      .filter((announcement) => announcement.isPinned)
                      .map((announcement) => (
                      <li className="border-t border-white/15 pt-3 first:border-0 first:pt-0" key={announcement.id}>
                        <p className="text-sm font-semibold">{announcement.title}</p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-white/75">
                          {announcement.message}
                        </p>
                      </li>
                      ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-sm text-white/65">No pinned announcements right now.</p>
                )}
                <div className="mt-4 border-t border-white/15 pt-3">
                  <h3 className="text-sm font-semibold">Business information</h3>
                  {operations.snapshot?.businessSettings.mobileMoneyNumber && (
                    <p className="mt-2 text-sm leading-5 text-white/75">
                      Mobile Money: {operations.snapshot.businessSettings.mobileMoneyAccountName}
                      {operations.snapshot.businessSettings.mobileMoneyAccountName ? " · " : ""}
                      {operations.snapshot.businessSettings.mobileMoneyNumber}
                    </p>
                  )}
                  {operations.snapshot?.businessSettings.whatsAppNumber && (
                    <p className="mt-2 text-sm text-white/75">
                      WhatsApp: {operations.snapshot.businessSettings.whatsAppNumber}
                    </p>
                  )}
                  {operations.snapshot?.businessSettings.deliveryInformation && (
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-5 text-white/75">
                      {operations.snapshot.businessSettings.deliveryInformation}
                    </p>
                  )}
                  {operations.snapshot?.businessSettings.shoppingInstructions && (
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-5 text-white/75">
                      {operations.snapshot.businessSettings.shoppingInstructions}
                    </p>
                  )}
                  {operations.snapshot?.businessSettings.paymentInstructions && (
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-5 text-white/75">
                      {operations.snapshot.businessSettings.paymentInstructions}
                    </p>
                  )}
                  {!operations.snapshot?.businessSettings.mobileMoneyNumber &&
                    !operations.snapshot?.businessSettings.whatsAppNumber &&
                    !operations.snapshot?.businessSettings.deliveryInformation &&
                    !operations.snapshot?.businessSettings.shoppingInstructions &&
                    !operations.snapshot?.businessSettings.paymentInstructions && (
                      <p className="mt-2 text-sm text-white/65">
                        Business payment and contact information has not been added.
                      </p>
                    )}
                </div>
              </>
            )}
            <div className="mt-4 border-t border-white/15 pt-3">
              <h3 className="text-sm font-semibold">Account access</h3>
              <PublicAccessLinks className="mt-1" onDarkBackground />
            </div>
          </section>
        )}
      </header>

      <main className="customer-live-main">
        <LiveVideoPlaceholder
          key={videoId}
          overlays={[...overlays, ...sharedOverlays]}
          onPlaybackStatusChange={setPlayback}
          showAudiencePanel={canUseCustomerEngagement}
          videoId={videoId}
        >
          {canUseCustomerEngagement ? (
            <CustomerCommentsPanel
              comments={comments}
              customerName={customer.tiktokName}
              onSendComment={addComment}
              onSendReaction={addReaction}
              hasOlderComments={operations.hasOlderMessages}
              isLoadingOlderComments={operations.isLoadingOlderMessages}
              olderCommentsError={operations.olderMessagesError}
              onLoadOlderComments={operations.loadOlderMessages}
              previewLabel={
                operations.error
                  ? "Sync unavailable"
                  : operations.snapshot?.persistenceMode === "supabase"
                    ? "Shared"
                    : "Local backend"
              }
              reactions={reactions}
            />
          ) : (
            <p
              className="rounded-control border border-white/15 bg-charcoal/90 px-4 py-3 text-sm leading-5 text-white"
              role="status"
            >
              {customerEngagementStatus}
            </p>
          )}
        </LiveVideoPlaceholder>
      </main>
    </div>
  );
}

function isReactionEmoji(value: string): value is ReactionEmoji {
  return REACTION_OPTIONS.some((reaction) => reaction.emoji === value);
}
