import { PublicAccessLinks } from "../../components/PublicAccessLinks";
import { Card } from "../../components/ui/Card";
import { NavigationBackButton } from "../../components/RoleAwareNavigation";
import daavisOriginalPhoto from "../../assets/daavis-live-original-circular-photo.png";
import { CustomerEntryForm } from "./CustomerEntryForm";
import type { CustomerEntryDetails } from "./types";

type CustomerWelcomeScreenProps = {
  initialName?: string;
  notice?: string | null;
  onContinue: (details: CustomerEntryDetails) => void | Promise<void>;
  onBack: () => void;
  onNavigate: (path: string) => void;
  showBackButton: boolean;
};

export function CustomerWelcomeScreen({
  initialName,
  notice,
  onContinue,
  onBack,
  showBackButton,
}: CustomerWelcomeScreenProps) {
  return (
    <div className="customer-welcome-page min-h-[100svh] bg-canvas">
      <div className="customer-welcome-shell mx-auto flex min-h-[100svh] w-full min-w-0 max-w-7xl flex-col px-4 sm:px-8">
        <header className="customer-welcome-header flex items-center py-5 sm:py-7">
          {showBackButton && <NavigationBackButton onBack={onBack} />}
        </header>

        <main className="customer-welcome-layout grid w-full min-w-0 flex-1 content-center items-center gap-6 pb-8 pt-2 sm:gap-9 sm:py-8 lg:grid-cols-[minmax(0,0.96fr)_minmax(0,1.04fr)] lg:gap-14">
          <div className="customer-welcome-title lg:col-span-2">
            <h1 className="sr-only">Welcome to Premium Collections</h1>
            <p className="sr-only">
              Discover your next favorite look. Enter your exact TikTok name to
              join. Watch Daavi showcase new styles live. Share your thoughts
              with the community. Enjoy a front-row seat to fashion. Find a
              look that feels like you.
            </p>
            <svg
              aria-hidden="true"
              className="customer-welcome-title__svg"
              focusable="false"
              viewBox="0 0 1000 100"
            >
              <defs>
                <clipPath
                  clipPathUnits="userSpaceOnUse"
                  id="customer-welcome-title-clip"
                >
                  <rect
                    className="customer-welcome-title__reveal"
                    height="100"
                    width="1000"
                  />
                </clipPath>
              </defs>
              <text
                className="customer-welcome-title__text customer-welcome-title__line customer-welcome-title__line--one"
                clipPath="url(#customer-welcome-title-clip)"
                lengthAdjust="spacingAndGlyphs"
                textLength="940"
                x="30"
                y="66"
              >
                Welcome to Premium Collections
              </text>
              <text
                className="customer-welcome-title__text customer-welcome-title__line customer-welcome-title__line--two"
                clipPath="url(#customer-welcome-title-clip)"
                lengthAdjust="spacingAndGlyphs"
                textLength="940"
                x="30"
                y="66"
              >
                Discover your next favorite look
              </text>
              <text
                className="customer-welcome-title__text customer-welcome-title__line customer-welcome-title__line--three"
                clipPath="url(#customer-welcome-title-clip)"
                lengthAdjust="spacingAndGlyphs"
                textLength="940"
                x="30"
                y="66"
              >
                Enter your exact TikTok name to join
              </text>
              <text
                className="customer-welcome-title__text customer-welcome-title__line customer-welcome-title__line--four"
                clipPath="url(#customer-welcome-title-clip)"
                lengthAdjust="spacingAndGlyphs"
                textLength="940"
                x="30"
                y="66"
              >
                Watch Daavi showcase new styles live
              </text>
              <text
                className="customer-welcome-title__text customer-welcome-title__line customer-welcome-title__line--five"
                clipPath="url(#customer-welcome-title-clip)"
                lengthAdjust="spacingAndGlyphs"
                textLength="940"
                x="30"
                y="66"
              >
                Share your thoughts with the community
              </text>
              <text
                className="customer-welcome-title__text customer-welcome-title__line customer-welcome-title__line--six"
                clipPath="url(#customer-welcome-title-clip)"
                lengthAdjust="spacingAndGlyphs"
                textLength="940"
                x="30"
                y="66"
              >
                Find a look that feels like you
              </text>
              <rect
                className="customer-welcome-title__cursor"
                height="52"
                rx="2"
                width="4"
                x="30"
                y="22"
              />
              <g className="customer-welcome-title__dots">
                <circle cx="982" cy="34" r="3" />
                <circle cx="992" cy="34" r="3" />
                <circle cx="982" cy="45" r="3" />
              </g>
            </svg>
          </div>

          <figure className="customer-welcome-portrait order-1 mx-auto w-[min(52vw,16rem)] min-w-0 sm:w-[min(60vw,20rem)] lg:order-2 lg:w-full lg:max-w-[24rem]">
            <div className="customer-welcome-portrait__frame">
              <svg
                aria-hidden="true"
                className="customer-welcome-portrait__ornament"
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

              <div className="customer-welcome-portrait__image-shell">
                <img
                  alt="Premium Collections clothing seller presenting garments beside bales of clothing"
                  className="customer-welcome-portrait__image"
                  decoding="async"
                  height={768}
                  src={daavisOriginalPhoto}
                  width={768}
                />
              </div>
            </div>
          </figure>

          <section className="customer-welcome-copy order-2 grid min-w-0 content-center gap-5 lg:order-1">
            <div>
              <p className="customer-welcome-copy__eyebrow">
                <span aria-hidden="true" />
                YOUR FRONT ROW TO FASHION
              </p>
              <h2 className="customer-welcome-copy__heading font-heading text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl">
                Live Shopping,
                <br />
                <span className="text-secondary">Made Easy.</span>
              </h2>
              <p className="customer-welcome-copy__intro">
                When Daavi is live, enjoy every look and join the conversation.
              </p>
            </div>

            <Card className="customer-welcome-form-card shadow-soft" padding="comfortable">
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

        <footer className="customer-welcome-footer border-t border-border/70 py-4 sm:py-5">
          <PublicAccessLinks />
        </footer>
      </div>
    </div>
  );
}
