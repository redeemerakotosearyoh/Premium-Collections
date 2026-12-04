import {
  Activity,
  LayoutDashboard,
  Radio,
  ShieldAlert,
  Server,
  type LucideIcon,
} from "lucide-react";

export type DeveloperSection =
  | "overview"
  | "live-operations"
  | "customers-claims"
  | "app-health"
  | "app-management";

export const developerNavigation: {
  id: DeveloperSection;
  label: string;
  icon: LucideIcon;
}[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "live-operations", label: "Live Operations", icon: Radio },
  { id: "customers-claims", label: "Customers & Claims", icon: ShieldAlert },
  { id: "app-health", label: "App Health", icon: Activity },
  { id: "app-management", label: "App Management", icon: Server },
];

export function getDeveloperSection(pathname: string): DeveloperSection {
  const section = pathname.split("/").filter(Boolean).pop();
  if (section === "people-moderation") {
    return "customers-claims";
  }
  if (section === "system-health") {
    return "app-health";
  }
  if (section === "settings" || section === "app-updates") {
    return "app-management";
  }
  return developerNavigation.find((item) => item.id === section)?.id ?? "overview";
}
