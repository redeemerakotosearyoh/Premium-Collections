import { useEffect, useState } from "react";
import { PublicAccessLinks } from "../../components/PublicAccessLinks";
import { NavigationBackButton } from "../../components/RoleAwareNavigation";
import daavisOriginalPhoto from "../../assets/daavis-live-original-circular-photo.webp";
import { LiveContactDetails } from "../live/LiveContactDetails";
import { CustomerEntryForm } from "./CustomerEntryForm";
import type { CustomerEntryDetails } from "./types";

const welcomeMessages = [
  "Welcome to Premium Collections",
  "Discover beautiful thrift styles.",
  "Find your next favourite look.",
];

type CustomerWelcomeScreenProps = {
  initialName?: string;
  focusNameInput?: boolean;
  isLiveVideoUnavailable?: boolean;
  notice?: string | null;
  onContinue: (details: CustomerEntryDetails) => void | Promise<void>;
  onBack: () => void;
  onNavigate: (path: string) => void;
  showBackButton: boolean;
};

export function CustomerWelcomeScreen({
  initialName,
  focusNameInput = false,
  isLiveVideoUnavailable = false,
  notice,
  onContinue,
  onBack,
  showBackButton,
}: CustomerWelcomeScreenProps) {
  const [prefersReducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [welcomeState, setWelcomeState] = useState({
    messageIndex: 0,
    typedMessage: "",
  });

  useEffect(() => {
    if (prefersReducedMotion) return;

    const message = welcomeMessages[welcomeState.messageIndex];
    let characterIndex = 0;
    let timer: number;
    let isActive = true;

    const typeNextCharacter = () => {
      if (!isActive) return;

      characterIndex += 1;
      setWelcomeState((currentState) => ({
        ...currentState,
        typedMessage: message.slice(0, characterIndex),
      }));

      if (characterIndex === message.length) {
        timer = window.setTimeout(() => {
          if (!isActive) return;
          setWelcomeState((currentState) => ({
            messageIndex:
              (currentState.messageIndex + 1) % welcomeMessages.length,
            typedMessage: "",
          }));
        }, 1_300);
        return;
      }

      timer = window.setTimeout(typeNextCharacter, 68);
    };

    timer = window.setTimeout(typeNextCharacter, 200);
    return () => {
      isActive = false;
      window.clearTimeout(timer);
    };
  }, [prefersReducedMotion, welcomeState.messageIndex]);

  return (
    <div className="customer-welcome-page min-h-[100svh] bg-canvas">
      <LiveContactDetails className="live-contact-details--welcome" />
      <div className="customer-welcome-shell mx-auto flex min-h-[100svh] w-full min-w-0 max-w-7xl flex-col px-4 sm:px-8">
        <header className="customer-welcome-header">
          {showBackButton ? (
            <NavigationBackButton onBack={onBack} />
          ) : (
            <span aria-hidden="true" className="customer-welcome-header__side" />
          )}
          <h1
            aria-live="off"
            className="customer-welcome-title__heading"
          >
            <span aria-hidden="true">
              {prefersReducedMotion
                ? welcomeMessages[0]
                : welcomeState.typedMessage}
              <span className="customer-welcome-title__cursor" />
            </span>
            <span className="sr-only">
              {welcomeMessages[welcomeState.messageIndex]}
            </span>
          </h1>
          <span aria-hidden="true" className="customer-welcome-header__side" />
        </header>

        <main className="customer-welcome-layout grid w-full min-w-0 flex-1 items-center">
          <figure className="customer-welcome-portrait mx-auto w-[min(52vw,15rem)] min-w-0 sm:w-[min(56vw,19rem)] lg:w-full">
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

          <img
            alt="Three coordinated thrift-fashion outfits arranged together"
            className="customer-welcome-fashion"
            decoding="async"
            height={768}
            src="/assets/premium-collections-fashion-composition.webp"
            width={768}
          />

          <section className="customer-welcome-copy mx-auto grid w-full min-w-0 max-w-lg gap-4">
            {notice && (
              <p
                className="rounded-control bg-warning-surface px-3 py-2 text-xs leading-5 text-warning"
                role="status"
              >
                {notice}
              </p>
            )}
            {isLiveVideoUnavailable && (
              <p
                className="rounded-control border border-border/70 bg-white/80 px-3 py-2 text-sm leading-5 text-primary"
                role="status"
              >
                The seller’s live video is not ready yet. You can enter your
                TikTok name now and wait here until it is available.
              </p>
            )}
            <CustomerEntryForm
              autoFocusName={focusNameInput}
              initialName={initialName}
              onContinue={onContinue}
            />
          </section>
        </main>

        <footer className="customer-welcome-footer border-t border-border/70 py-4 sm:py-5">
          <PublicAccessLinks />
        </footer>
      </div>
    </div>
  );
}
