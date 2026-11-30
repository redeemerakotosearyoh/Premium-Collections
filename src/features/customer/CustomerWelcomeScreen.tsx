import { ArrowLeft } from "lucide-react";
import { PublicAccessLinks } from "../../components/PublicAccessLinks";
import { Card } from "../../components/ui/Card";
import daavisOriginalPhoto from "../../assets/daavis-live-original-circular-photo.png";
import { CustomerEntryForm } from "./CustomerEntryForm";
import type { CustomerEntryDetails } from "./types";

type CustomerWelcomeScreenProps = {
  initialName?: string;
  notice?: string | null;
  onBackToInstall?: () => void;
  onContinue: (details: CustomerEntryDetails) => void | Promise<void>;
};

export function CustomerWelcomeScreen({
  initialName,
  notice,
  onBackToInstall,
  onContinue,
}: CustomerWelcomeScreenProps) {
  return (
    <div className="min-h-screen bg-canvas">
      <div className="mx-auto flex min-h-screen max-w-7xl flex-col px-4 sm:px-8">
        <header className="flex items-center justify-between gap-4 py-5 sm:py-7">
          <p className="font-heading text-sm font-bold tracking-[0.16em] text-primary sm:text-base">
            DAAVI&apos;S LIVE
          </p>
          {onBackToInstall && (
            <button
              aria-label="Back to app installation"
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-control px-2 text-xs font-medium text-secondary transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
              onClick={onBackToInstall}
              type="button"
            >
              <ArrowLeft aria-hidden="true" size={16} />
              Back to install
            </button>
          )}
        </header>

        <main className="grid flex-1 items-center gap-7 pb-8 pt-2 sm:gap-9 sm:py-8 lg:grid-cols-[minmax(0,0.96fr)_minmax(0,1.04fr)] lg:gap-14">
          <figure className="order-1 mx-auto w-[min(88vw,28rem)] sm:w-[min(72vw,30rem)] lg:order-2 lg:w-full lg:max-w-[31rem]">
            <div className="relative aspect-square">
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full text-border"
                fill="none"
                viewBox="0 0 100 100"
              >
                <circle
                  cx="50"
                  cy="50"
                  r="49"
                  stroke="currentColor"
                  strokeWidth="0.35"
                />
                <circle
                  cx="50"
                  cy="50"
                  r="46.8"
                  stroke="currentColor"
                  strokeDasharray="0.7 2.8"
                  strokeLinecap="round"
                  strokeWidth="0.3"
                />
                <path
                  d="M88 6v5m-2.5-2.5h5"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeWidth="0.8"
                />
                <circle cx="88" cy="8.5" r="0.8" fill="currentColor" />
              </svg>

              <div className="absolute inset-[5%] overflow-hidden rounded-full border border-border bg-soft-grey p-1.5 sm:p-2">
                <img
                  alt="Daavi's Live clothing seller presenting garments beside bales of clothing"
                  className="h-full w-full rounded-full object-contain transition-transform duration-500 ease-standard motion-safe:hover:scale-[1.01]"
                  decoding="async"
                  height={768}
                  src={daavisOriginalPhoto}
                  width={768}
                />
              </div>
            </div>
          </figure>

          <section className="order-2 grid content-center gap-5 lg:order-1">
            <div>
              <h1 className="font-heading text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl">
                Live Shopping,
                <br />
                <span className="text-secondary">Made Easy.</span>
              </h1>
            </div>

            <Card className="shadow-soft" padding="comfortable">
              {notice && (
                <p
                  className="mb-4 rounded-control bg-warning-surface px-3 py-2 text-xs leading-5 text-warning"
                  role="status"
                >
                  {notice}
                </p>
              )}
              <CustomerEntryForm
                initialName={initialName}
                onContinue={onContinue}
              />
            </Card>
          </section>
        </main>

        <footer className="border-t border-border/70 py-4 sm:py-5">
          <PublicAccessLinks />
        </footer>
      </div>
    </div>
  );
}
