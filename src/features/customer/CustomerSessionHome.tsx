import { useMemo } from "react";
import { ArrowRight, CircleAlert, Radio, UserRoundPen } from "lucide-react";
import { PublicAccessLinks } from "../../components/PublicAccessLinks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import type { SharedLiveSession } from "../live/sharedLiveSessionContext";
import type { CustomerEntryDetails } from "./types";

type CustomerSessionHomeProps = {
  customer: CustomerEntryDetails;
  isReturning: boolean;
  identityNotice: string | null;
  session: SharedLiveSession | null;
  sessionError: string | null;
  isSessionLoading: boolean;
  videoAvailable: boolean;
  isYouTubeConnectionLoading: boolean;
  youTubeConnectionError: string | null;
  onEditName: () => void;
  onJoinLive: () => void;
  onRetryStatus: () => void;
};

export function CustomerSessionHome({
  customer,
  isReturning,
  identityNotice,
  session,
  sessionError,
  isSessionLoading,
  videoAvailable,
  isYouTubeConnectionLoading,
  youTubeConnectionError,
  onEditName,
  onJoinLive,
  onRetryStatus,
}: CustomerSessionHomeProps) {
  const greetingName = useMemo(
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
    !isChecking && !isUnavailable && session?.status === "live";
  const isVideoAvailable =
    !isYouTubeConnectionLoading &&
    !youTubeConnectionError &&
    videoAvailable;

  return (
    <div className="min-h-[100svh] bg-canvas text-primary">
      <header className="mx-auto flex min-h-16 max-w-6xl items-center px-5 sm:px-8">
        <p className="font-heading text-sm font-bold tracking-[0.16em]">
          DAAVI&apos;S LIVE
        </p>
      </header>

      <main className="mx-auto grid min-h-[calc(100svh-4rem)] w-full max-w-6xl place-items-center px-4 pb-4 pt-8 sm:px-8">
        <Card
          aria-labelledby="customer-session-title"
          className="w-full min-w-0 max-w-xl shadow-soft"
          padding="comfortable"
        >
          <div className="flex items-center justify-between gap-3">
            <Badge
              variant={
                isUnavailable ? "neutral" : isLive ? "success" : "neutral"
              }
            >
              {isChecking
                ? "CHECKING"
                : isUnavailable
                  ? "STATUS UNAVAILABLE"
                  : isLive
                    ? "SESSION ACTIVE"
                    : "OFFLINE"}
            </Badge>
          </div>

          <h1
            className="mt-3 font-heading text-3xl font-semibold leading-tight tracking-tight sm:text-4xl"
            id="customer-session-title"
          >
            {isReturning ? "Welcome back," : "Welcome,"}{" "}
            <span className="text-secondary">{greetingName}!</span>
          </h1>
          <p className="mt-2 text-sm leading-6 text-secondary">
            {isChecking
              ? "Checking the shared live status…"
              : isUnavailable
                ? "Live status is unavailable."
                : isLive
                  ? "The Daavi's Live app session is active."
                  : "The Daavi's Live app session is offline."}
          </p>

          {isLive && !isVideoAvailable && (
            <p
              className="mt-4 flex items-start gap-2 rounded-control bg-warning-surface px-3 py-2 text-sm leading-5 text-warning"
              role="status"
            >
              <CircleAlert aria-hidden="true" className="mt-0.5 shrink-0" size={16} />
              {isYouTubeConnectionLoading
                ? "The app session is active. Checking the shared YouTube connection."
                : youTubeConnectionError
                  ? "The app session is active, but the shared YouTube connection could not be verified."
                  : "The app session is active, but no shared YouTube video is connected."}
            </p>
          )}

          {isLive && isVideoAvailable && (
            <Button className="mt-6 min-h-12 w-full" onClick={onJoinLive}>
              <Radio aria-hidden="true" size={17} />
              Join the live shopping room
              <ArrowRight aria-hidden="true" size={16} />
            </Button>
          )}

          {isUnavailable && (
            <Button
              className="mt-6 w-full"
              onClick={onRetryStatus}
              variant="secondary"
            >
              Check live status
            </Button>
          )}

          {identityNotice && (
            <p
              className="mt-4 rounded-control bg-warning-surface px-3 py-2 text-xs leading-5 text-warning"
              role="status"
            >
              {identityNotice}
            </p>
          )}

          <button
            className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-control px-2 text-sm font-medium text-secondary transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
            onClick={onEditName}
            type="button"
          >
            <UserRoundPen aria-hidden="true" size={16} />
            Edit TikTok name
          </button>
        </Card>
      </main>

      <footer className="border-t border-border/70 px-4 py-4 sm:px-8">
        <PublicAccessLinks />
      </footer>
    </div>
  );
}
