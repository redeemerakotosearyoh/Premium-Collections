/**
 * Shared public access links to the two login interfaces. Rendered on every
 * customer-facing page so access to both logins is always available, without
 * exposing any dashboard itself.
 */
export function PublicAccessLinks({
  className = "",
  onDarkBackground = false,
}: {
  className?: string;
  onDarkBackground?: boolean;
}) {
  const linkColor = onDarkBackground
    ? "text-white/80 hover:text-white focus-visible:ring-white/40"
    : "text-muted hover:text-primary focus-visible:ring-charcoal/20";

  return (
    <nav
      aria-label="Account access"
      className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-1 sm:justify-end ${className}`}
    >
      <a
        className={`inline-flex min-h-11 items-center rounded-control px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 ${linkColor}`}
        href="/business/login"
      >
        Business Owner Access
      </a>
      <a
        className={`inline-flex min-h-11 items-center rounded-control px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 ${linkColor}`}
        href="/developer/login"
      >
        Developer Access
      </a>
    </nav>
  );
}
