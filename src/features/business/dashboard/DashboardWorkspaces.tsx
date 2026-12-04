import {
  CircleHelp,
  Clock3,
  Megaphone,
  Pause,
  Play,
  Settings,
  Tag,
  Users,
  Link2,
  Volume2,
  VolumeX,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { LiveVideoPlaceholder } from "../../customer/components/LiveVideoPlaceholder";
import type { DashboardSection } from "./DashboardSections";

type DashboardWorkspaceSection = Exclude<DashboardSection, "overview">;

export function DashboardWorkspace({
  section,
}: {
  section: DashboardWorkspaceSection;
}) {
  switch (section) {
    case "live-studio":
      return <LiveStudioWorkspace />;
    case "claims":
      return <ClaimsWorkspace />;
    case "announcements":
      return <AnnouncementsWorkspace />;
    case "audience":
      return <AudienceWorkspace />;
    case "session-history":
      return <SessionHistoryWorkspace />;
    case "settings":
      return <SettingsWorkspace />;
  }
}

function LiveStudioWorkspace() {
  const playbackControls = [
    { label: "Pause all viewers", icon: Pause },
    { label: "Resume all viewers", icon: Play },
    { label: "Mute all viewers", icon: VolumeX },
    { label: "Unmute all viewers", icon: Volume2 },
  ];

  return (
    <div className="grid gap-6">
      <section
        aria-labelledby="room-preview-heading"
        className="mx-auto w-full max-w-[36rem]"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              className="font-heading text-lg font-semibold tracking-tight"
              id="room-preview-heading"
            >
              Customer room preview
            </h2>
            <p className="mt-1 text-sm leading-6 text-secondary">
              The video and customer comments stay together in this workspace.
            </p>
          </div>
          <Badge variant="neutral">Offline</Badge>
        </div>
        <LiveVideoPlaceholder
          announcements={null}
          likeCount={null}
          liveStatus="unavailable"
        >
          <LiveCommentsWorkspace />
        </LiveVideoPlaceholder>
      </section>

      <section
        aria-labelledby="youtube-connection-heading"
        className="grid content-start gap-6"
      >
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2
                className="font-heading text-lg font-semibold tracking-tight"
                id="youtube-connection-heading"
              >
                YouTube connection
              </h2>
              <p className="mt-1 text-sm leading-6 text-secondary">
                Use the same YouTube Live link whether you broadcast with
                YouTube or PRISM.
              </p>
            </div>
            <Badge variant="warning">Not connected</Badge>
          </div>

          <Card>
            <div className="flex items-start gap-3">
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-soft-grey text-secondary">
                <Link2 aria-hidden="true" size={19} />
              </span>
              <div>
                <p className="font-medium text-primary">
                  Connect a YouTube Live video
                </p>
                <p className="mt-1 text-sm leading-6 text-secondary">
                  Start the broadcast on Phone 1. This page prepares the
                  Premium Collections room; it does not start the camera or
                  broadcast.
                </p>
              </div>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <div className="grid gap-2">
                <label
                  className="text-sm font-medium text-primary"
                  htmlFor="youtube-live-link"
                >
                  YouTube Live link
                </label>
                <input
                  className="min-h-11 w-full rounded-control border border-border bg-soft-grey px-3 text-sm text-secondary placeholder:text-muted disabled:cursor-not-allowed"
                  disabled
                  id="youtube-live-link"
                  placeholder="Paste the link shared from Phone 1"
                  type="url"
                />
              </div>
              <Button className="min-h-11 sm:min-w-36" disabled type="button">
                Connect video
              </Button>
            </div>

            <p className="mt-3 text-xs leading-5 text-muted">
              Link saving and shared session storage are not connected yet.
              Nothing entered here would be saved.
            </p>
            <p className="mt-4 border-t border-border pt-4 text-sm leading-6 text-secondary">
              Broadcast from YouTube or PRISM on Phone 1. Keep this Live Studio
              open on Phone 2 to monitor the video and customer comments
              together.
            </p>
          </Card>
        </div>

        <div aria-labelledby="video-controls-heading">
          <div className="mb-3">
            <h2
              className="font-heading text-lg font-semibold tracking-tight"
              id="video-controls-heading"
            >
              Customer video controls
            </h2>
            <p className="mt-1 text-sm leading-6 text-secondary">
              Future controls will affect the embedded player in Premium
              Collections, not the YouTube broadcast or the seller&apos;s
              microphone.
            </p>
          </div>
          <Card>
            <div className="grid gap-3 sm:grid-cols-2">
              {playbackControls.map(({ label, icon: Icon }) => (
                <Button
                  className="min-h-12 justify-start"
                  disabled
                  key={label}
                  variant="secondary"
                >
                  <Icon aria-hidden="true" size={17} />
                  {label}
                </Button>
              ))}
            </div>
            <p className="mt-4 text-xs leading-5 text-muted">
              Controls are unavailable until customer video synchronization
              is implemented.
            </p>
          </Card>
        </div>
      </section>
    </div>
  );
}

function LiveCommentsWorkspace() {
  return (
    <section
      aria-labelledby="business-live-comments-heading"
      className="flex min-w-0 flex-col gap-2 bg-gradient-to-t from-charcoal/95 via-charcoal/80 to-transparent px-3 pb-0 pt-8 text-white sm:px-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2
            className="font-heading text-sm font-semibold"
            id="business-live-comments-heading"
          >
            Live customer comments
          </h2>
          <p className="mt-1 text-xs text-white/70">
            Customer TikTok names and messages will appear here.
          </p>
        </div>
        <Badge className="shrink-0 bg-white/15 text-white">Offline</Badge>
      </div>
      <p className="text-[0.7rem] leading-4 text-white/70">
        Scroll the comments to see earlier messages.
      </p>
      <div
        aria-label="Live customer comments"
        aria-live="polite"
        className="flex min-h-16 max-h-[min(28svh,14rem)] flex-col items-center justify-center overflow-y-auto overscroll-contain rounded-control border border-white/15 bg-charcoal/25 p-2.5 text-center"
        role="log"
      >
        <p className="text-sm leading-5 text-white/75">
          No comments yet. Customer names and messages will appear here when
          live chat is connected.
        </p>
      </div>
      <div className="flex gap-2">
        <input
          aria-label="Reply to customer comments"
          className="min-h-11 min-w-0 flex-1 rounded-control border border-white/20 bg-white/95 px-3 text-sm text-primary disabled:cursor-not-allowed"
          disabled
          placeholder="Replies will be available when chat is connected"
          type="text"
        />
        <Button
          className="bg-white text-charcoal hover:bg-soft-grey"
          disabled
          type="button"
        >
          Reply
        </Button>
      </div>
      <div className="flex items-start gap-2 rounded-control bg-charcoal/40 p-2.5 text-xs leading-5 text-white/75">
        <CircleHelp
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-white/70"
          size={16}
        />
        <span>
          Live comments and moderation are not connected to a shared backend
          yet.
        </span>
      </div>
    </section>
  );
}

function ClaimsWorkspace() {
  const statuses = ["New", "Noted", "Labelled", "Completed", "Cancelled"];

  return (
    <div className="grid gap-6">
      <Card>
        <div className="flex items-start gap-3">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-soft-grey text-secondary">
            <Tag aria-hidden="true" size={19} />
          </span>
          <div>
            <h2 className="font-heading text-base font-semibold">
              Manual garment claims
            </h2>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-secondary">
              Customers comment W when interested. Identify them by their
              TikTok name, then label the garment yourself. Premium Collections
              does not automatically assign products.
            </p>
          </div>
        </div>
        <div
          aria-label="Claim statuses"
          className="mt-5 flex flex-wrap gap-2"
        >
          {statuses.map((status) => (
            <Badge key={status} variant="neutral">
              {status}
            </Badge>
          ))}
        </div>
      </Card>

      <Card className="min-h-64 p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
          <h2 className="font-heading text-base font-semibold">
            Claim activity
          </h2>
          <span className="text-xs text-muted">
            Records unavailable until backend connection
          </span>
        </div>
        <WorkspaceEmptyState
          description="Customer names and claim updates will be listed here when live comments are connected."
          icon={Tag}
          title="No claim records available"
        />
      </Card>
    </div>
  );
}

function AnnouncementsWorkspace() {
  const announcementTypes = [
    ["Mobile Money number", "Payment details shared with customers."],
    ["Account name", "The name customers should confirm before paying."],
    ["WhatsApp contact", "A business contact for customer questions."],
    ["Delivery information", "Delivery details and service area."],
    ["Shopping instructions", "How customers should make a request during a live."],
  ];

  return (
    <div className="grid gap-6">
      <Card>
        <div className="flex items-start gap-3">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-soft-grey text-secondary">
            <Megaphone aria-hidden="true" size={19} />
          </span>
          <div>
            <h2 className="font-heading text-base font-semibold">
              Pinned customer information
            </h2>
            <p className="mt-1 text-sm leading-6 text-secondary">
              Important announcements will be managed here and displayed in the
              customer room when published.
            </p>
          </div>
        </div>
      </Card>

      <section aria-label="Announcement types" className="grid gap-3 md:grid-cols-2">
        {announcementTypes.map(([title, description]) => (
          <Card className="flex items-start justify-between gap-4" key={title}>
            <div>
              <h3 className="text-sm font-semibold text-primary">{title}</h3>
              <p className="mt-1 text-sm leading-6 text-secondary">
                {description}
              </p>
            </div>
            <Badge className="shrink-0" variant="neutral">
              Not configured
            </Badge>
          </Card>
        ))}
      </section>

      <p className="text-xs leading-5 text-muted">
        No payment numbers or contact details have been added to this preview.
      </p>
    </div>
  );
}

function AudienceWorkspace() {
  return (
    <Card className="min-h-72">
      <WorkspaceEmptyState
        description="Viewer activity and audience statistics will appear here when reliable data is available."
        icon={Users}
        title="Audience data is unavailable"
      />
      <p className="mt-4 text-center text-xs leading-5 text-muted">
        No viewer counts or engagement statistics are being estimated.
      </p>
    </Card>
  );
}

function SessionHistoryWorkspace() {
  return (
    <Card className="min-h-72">
      <WorkspaceEmptyState
        description="Previous Premium Collections sessions will be listed here after session history is connected."
        icon={Clock3}
        title="No session history available"
      />
    </Card>
  );
}

function SettingsWorkspace() {
  const settingsSections = [
    ["Business profile", "Business name and profile information."],
    ["Owner account", "Username and account access."],
    ["Password", "Change the business-owner password."],
    ["Payment information", "Mobile Money number and account name."],
    ["WhatsApp information", "Business contact details."],
    ["Notifications", "Preferences for live-session activity."],
    ["Session management", "Review signed-in devices and sessions."],
  ];

  return (
    <div className="grid gap-3 md:grid-cols-2">
      {settingsSections.map(([title, description]) => (
        <Card className="flex items-start gap-3" key={title}>
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-soft-grey text-muted">
            <Settings aria-hidden="true" size={17} />
          </span>
          <div className="flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-primary">{title}</h2>
              <Badge variant="neutral">Not configured</Badge>
            </div>
            <p className="mt-1 text-sm leading-6 text-secondary">
              {description}
            </p>
          </div>
        </Card>
      ))}
    </div>
  );
}

function WorkspaceEmptyState({
  description,
  icon: Icon,
  title,
}: {
  description: string;
  icon: LucideIcon;
  title: string;
}) {
  return (
    <div className="flex min-h-48 flex-col items-center justify-center px-5 py-8 text-center">
      <span className="inline-flex size-11 items-center justify-center rounded-full bg-soft-grey text-muted">
        <Icon aria-hidden="true" size={20} />
      </span>
      <p className="mt-3 text-sm font-medium text-primary">{title}</p>
      <p className="mt-1 max-w-lg text-sm leading-6 text-secondary">
        {description}
      </p>
    </div>
  );
}
