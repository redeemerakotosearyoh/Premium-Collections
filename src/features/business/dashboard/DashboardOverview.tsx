import {
  ArrowRight,
  Clock3,
  Eye,
  Radio,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import {
  dashboardNavigation,
  type DashboardSection,
} from "./DashboardSections";

type DashboardOverviewProps = {
  onNavigate: (section: DashboardSection) => void;
};

const quickAccessSections: readonly DashboardSection[] = [
  "live-studio",
  "claims",
  "announcements",
];

export function DashboardOverview({ onNavigate }: DashboardOverviewProps) {
  const quickAccess = quickAccessSections.map((section) =>
    dashboardNavigation.find((item) => item.id === section),
  );

  return (
    <div className="grid gap-6">
      <section aria-labelledby="session-overview-heading">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              className="font-heading text-lg font-semibold tracking-tight"
              id="session-overview-heading"
            >
              Live session
            </h2>
            <p className="mt-1 text-sm leading-6 text-secondary">
              Session information appears here when a live room is configured.
            </p>
          </div>
          <Button
            className="min-h-11"
            onClick={() => onNavigate("live-studio")}
            variant="secondary"
          >
            Open Live Studio
            <ArrowRight aria-hidden="true" size={16} />
          </Button>
        </div>

        <Card className="overflow-hidden p-0">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-5 sm:px-6">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-soft-grey text-secondary">
                <Radio aria-hidden="true" size={19} />
              </span>
              <div>
                <p className="font-medium text-primary">
                  No active Premium Collections session
                </p>
                <p className="mt-1 text-sm leading-6 text-secondary">
                  The YouTube broadcast is started separately on Phone 1.
                </p>
              </div>
            </div>
            <Badge variant="neutral">Offline</Badge>
          </div>

          <dl className="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <SessionFact
              icon={Radio}
              label="YouTube connection"
              value="Not connected"
            />
            <SessionFact
              icon={Clock3}
              label="Session duration"
              value="Unavailable"
            />
            <SessionFact
              icon={Eye}
              label="Viewers"
              value="Unavailable"
              hint="Reliable viewer data is not connected."
            />
          </dl>
        </Card>
      </section>

      <section aria-labelledby="quick-access-heading">
        <div className="mb-3">
          <h2
            className="font-heading text-lg font-semibold tracking-tight"
            id="quick-access-heading"
          >
            Quick access
          </h2>
          <p className="mt-1 text-sm leading-6 text-secondary">
            Go straight to the tools used during a live shopping session.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {quickAccess.map((item) =>
            item ? (
              <button
                className="group flex min-h-24 items-center justify-between gap-4 rounded-card border border-border bg-white px-4 py-4 text-left transition-colors hover:bg-soft-grey focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
                key={item.id}
                onClick={() => onNavigate(item.id)}
                type="button"
              >
                <span className="flex items-center gap-3">
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-soft-grey text-secondary">
                    <item.icon aria-hidden="true" size={18} />
                  </span>
                  <span className="font-medium text-primary">{item.label}</span>
                </span>
                <ArrowRight
                  aria-hidden="true"
                  className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5"
                  size={17}
                />
              </button>
            ) : null,
          )}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.25fr_0.75fr]">
        <section aria-labelledby="recent-activity-heading">
          <div className="mb-3">
            <h2
              className="font-heading text-lg font-semibold tracking-tight"
              id="recent-activity-heading"
            >
              Recent activity
            </h2>
          </div>
          <Card className="min-h-44">
            <div className="flex h-full min-h-32 flex-col items-center justify-center text-center">
              <span className="inline-flex size-10 items-center justify-center rounded-full bg-soft-grey text-muted">
                <Clock3 aria-hidden="true" size={19} />
              </span>
              <p className="mt-3 text-sm font-medium text-primary">
                No activity to show yet
              </p>
              <p className="mt-1 max-w-md text-sm leading-6 text-secondary">
                Customer joins, comments and claim updates will appear when
                session activity is connected.
              </p>
            </div>
          </Card>
        </section>

        <section aria-labelledby="business-profile-heading">
          <div className="mb-3">
            <h2
              className="font-heading text-lg font-semibold tracking-tight"
              id="business-profile-heading"
            >
              Business information
            </h2>
          </div>
          <Card className="min-h-44">
            <div className="flex items-start gap-3">
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-soft-grey text-secondary">
                <UserRound aria-hidden="true" size={19} />
              </span>
              <div>
                <p className="font-medium text-primary">
                  Business profile not configured
                </p>
                <p className="mt-1 text-sm leading-6 text-secondary">
                  Business details will be available after account settings are
                  connected.
                </p>
                <Button
                  className="mt-3 px-2"
                  onClick={() => onNavigate("settings")}
                  variant="subtle"
                >
                  View settings
                  <ArrowRight aria-hidden="true" size={15} />
                </Button>
              </div>
            </div>
          </Card>
        </section>
      </div>
    </div>
  );
}

function SessionFact({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="flex min-h-24 items-start gap-3 px-5 py-4 sm:px-6">
      <Icon aria-hidden="true" className="mt-0.5 shrink-0 text-muted" size={17} />
      <div>
        <dt className="text-xs font-medium text-muted">{label}</dt>
        <dd className="mt-1 text-sm font-semibold text-primary">{value}</dd>
        {hint && <p className="mt-1 text-xs leading-5 text-muted">{hint}</p>}
      </div>
    </div>
  );
}
