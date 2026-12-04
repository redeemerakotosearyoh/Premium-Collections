import {
  History,
  LayoutDashboard,
  Megaphone,
  Radio,
  Settings,
  Tag,
  Users,
  type LucideIcon,
} from "lucide-react";

export type DashboardSection =
  | "overview"
  | "live-studio"
  | "claims"
  | "announcements"
  | "audience"
  | "session-history"
  | "settings";

export type DashboardNavigationItem = {
  id: DashboardSection;
  label: string;
  description: string;
  icon: LucideIcon;
};

export const dashboardNavigation: readonly DashboardNavigationItem[] = [
  {
    id: "overview",
    label: "Overview",
    description: "A clear view of today’s live-shopping activity.",
    icon: LayoutDashboard,
  },
  {
    id: "live-studio",
    label: "Live Studio",
    description:
      "Monitor the live video and customer comments together in one workspace.",
    icon: Radio,
  },
  {
    id: "claims",
    label: "Claims",
    description: "Track customer W requests as garments are labelled.",
    icon: Tag,
  },
  {
    id: "announcements",
    label: "Announcements",
    description: "Prepare the messages customers need during a live session.",
    icon: Megaphone,
  },
  {
    id: "audience",
    label: "Audience",
    description: "See reliable viewer activity when it is available.",
    icon: Users,
  },
  {
    id: "session-history",
    label: "Session History",
    description: "Review previous Premium Collections sessions.",
    icon: History,
  },
  {
    id: "settings",
    label: "Settings",
    description: "Business profile, owner access and preferences.",
    icon: Settings,
  },
];

export const primaryMobileSections: readonly DashboardSection[] = [
  "overview",
  "live-studio",
  "claims",
];

export function getDashboardSection(pathname: string): DashboardSection {
  const lastSegment = pathname.split("/").filter(Boolean).pop();
  if (lastSegment === "live-chat") {
    return "live-studio";
  }

  return (
    dashboardNavigation.find((item) => item.id === lastSegment)?.id ??
    "overview"
  );
}
