import {
  LayoutDashboard,
  Radio,
  ShieldAlert,
  Server,
  type LucideIcon,
} from "lucide-react";

export type DeveloperSection =
  | "overview"
  | "live-operations"
  | "people-moderation"
  | "system-health";

export const developerNavigation: {
  id: DeveloperSection;
  label: string;
  icon: LucideIcon;
}[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "live-operations", label: "Live Control", icon: Radio },
  { id: "people-moderation", label: "People & Moderation", icon: ShieldAlert },
  { id: "system-health", label: "System Health & App Management", icon: Server },
];

export function getDeveloperSection(pathname: string): DeveloperSection {
  const section = pathname.split("/").filter(Boolean).pop();
  if (section === "settings" || section === "app-updates") {
    return "system-health";
  }
  return developerNavigation.find((item) => item.id === section)?.id ?? "overview";
}
