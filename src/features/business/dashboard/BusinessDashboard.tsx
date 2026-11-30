import { LiveStudioWorkspace } from "./LiveStudioWorkspace";

type BusinessDashboardProps = {
  onLogout: () => void;
};

export function BusinessDashboard({ onLogout }: BusinessDashboardProps) {
  return <LiveStudioWorkspace onLogout={onLogout} />;
}
