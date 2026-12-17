import { LiveStudioWorkspace } from "./LiveStudioWorkspace";

type BusinessDashboardProps = {
  onLogout: () => void;
  onBack: () => void;
  onClosePreLive: () => void;
};

export function BusinessDashboard({
  onLogout,
  onBack,
  onClosePreLive,
}: BusinessDashboardProps) {
  return (
    <LiveStudioWorkspace
      onLogout={onLogout}
      onBack={onBack}
      onClosePreLive={onClosePreLive}
    />
  );
}
