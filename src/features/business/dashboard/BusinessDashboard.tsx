import { LiveStudioWorkspace } from "./LiveStudioWorkspace";

type BusinessDashboardProps = {
  onLogout: () => void;
  onBack: () => void;
  onNavigate: (path: string) => void;
};

export function BusinessDashboard({
  onLogout,
  onBack,
  onNavigate,
}: BusinessDashboardProps) {
  return (
    <LiveStudioWorkspace
      onLogout={onLogout}
      onBack={onBack}
      onNavigate={onNavigate}
    />
  );
}
