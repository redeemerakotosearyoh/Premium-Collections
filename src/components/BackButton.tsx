import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { readPublicReturnPath } from "./publicReturnPath";

type BackButtonProps = {
  ariaLabel: string;
  children: ReactNode;
  className?: string;
  fallback?: string;
};

/**
 * Page-level back navigation. Returns to the last recorded public page when
 * one exists (in-app navigation), otherwise to the fallback destination such
 * as the public homepage. This also works when a login page is opened directly
 * with no browser history.
 */
export function BackButton({
  ariaLabel,
  children,
  className = "",
  fallback = "/",
}: BackButtonProps) {
  const destination = readPublicReturnPath() ?? fallback;

  return (
    <a
      aria-label={ariaLabel}
      className={`inline-flex min-h-11 items-center gap-2 rounded-control transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20 ${className}`}
      href={destination}
    >
      <ArrowLeft aria-hidden="true" size={16} />
      {children}
    </a>
  );
}
