import { ArrowRight } from "lucide-react";
import { NavigationBackButton } from "../../components/RoleAwareNavigation";
import { Button } from "../../components/ui/Button";

type BusinessAccessPageProps = {
  onBack: () => void;
  onContinue: () => void;
};

export function BusinessAccessPage({
  onBack,
  onContinue,
}: BusinessAccessPageProps) {
  return (
    <div className="flex min-h-[100svh] flex-col bg-canvas">
      <header className="mx-auto flex w-full max-w-7xl items-center gap-4 px-4 py-4 sm:px-8 sm:py-6">
        <NavigationBackButton
          backLabel="Back to public home"
          onBack={onBack}
        />
        <a
          aria-label="Premium Collections home"
          className="font-heading text-base font-bold tracking-tight text-primary sm:text-lg"
          href="/"
        >
          Premium Collections
        </a>
      </header>
      <main className="mx-auto flex w-full max-w-7xl flex-1 items-center px-4 py-8 sm:px-8">
        <section className="mx-auto w-full max-w-xl rounded-3xl border border-border bg-white p-6 shadow-soft sm:p-10">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
            Business owner portal
          </p>
          <h1 className="mt-3 font-heading text-3xl font-semibold tracking-tight text-primary sm:text-4xl">
            Business access
          </h1>
          <p className="mt-4 text-sm leading-6 text-secondary sm:text-base sm:leading-7">
            Sign in to prepare and manage your Premium Collections live-shopping
            sessions.
          </p>
          <Button
            className="mt-7 min-h-12 w-full justify-center"
            onClick={onContinue}
            type="button"
          >
            Continue to owner sign in
            <ArrowRight aria-hidden="true" size={17} />
          </Button>
        </section>
      </main>
    </div>
  );
}
