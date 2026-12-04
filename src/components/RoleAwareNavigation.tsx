import { useEffect, useState } from "react";
import { ArrowLeft, Menu, X, type LucideIcon } from "lucide-react";

export type AppNavigationItem = {
  label: string;
  onSelect: () => void;
  icon: LucideIcon;
  isActive?: boolean;
};

export function NavigationBackButton({
  onBack,
  backLabel = "Go back",
  dark = false,
}: {
  onBack: () => void;
  backLabel?: string;
  dark?: boolean;
}) {
  const controlClass = dark
    ? "border-white/20 text-white hover:bg-white/10 focus-visible:ring-white/40"
    : "border-border text-primary hover:bg-soft-grey focus-visible:ring-charcoal/20";

  return (
    <button
      aria-label={backLabel}
      className={`inline-flex size-10 shrink-0 items-center justify-center rounded-control border transition-colors focus-visible:outline-none focus-visible:ring-2 ${controlClass}`}
      onClick={onBack}
      title={backLabel}
      type="button"
    >
      <ArrowLeft aria-hidden="true" size={18} />
    </button>
  );
}

export function RoleAwareNavigation({
  items,
  menuLabel = "Open navigation menu",
  dark = false,
}: {
  items: AppNavigationItem[];
  menuLabel?: string;
  dark?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isOpen]);

  const controlClass = dark
    ? "border-white/20 text-white hover:bg-white/10 focus-visible:ring-white/40"
    : "border-border text-primary hover:bg-soft-grey focus-visible:ring-charcoal/20";

  return (
    <div className="relative">
      <button
        aria-controls="app-navigation-menu"
        aria-expanded={isOpen}
        aria-label={isOpen ? "Close navigation menu" : menuLabel}
        className={`inline-flex size-10 shrink-0 items-center justify-center rounded-control border transition-colors focus-visible:outline-none focus-visible:ring-2 ${controlClass}`}
        onClick={() => setIsOpen((open) => !open)}
        title={isOpen ? "Close navigation menu" : menuLabel}
        type="button"
      >
        {isOpen ? <X aria-hidden="true" size={18} /> : <Menu aria-hidden="true" size={18} />}
      </button>
      {isOpen && (
        <nav
          aria-label="Application navigation"
          className={`absolute right-0 top-full z-50 mt-2 grid max-h-[min(70svh,32rem)] w-64 gap-1 overflow-y-auto rounded-card border p-2 shadow-soft ${
            dark
              ? "border-white/15 bg-[#202020] text-white"
              : "border-border bg-white text-primary"
          }`}
          id="app-navigation-menu"
        >
          {items.map(({ icon: Icon, isActive, label, onSelect }) => (
            <button
              aria-current={isActive ? "page" : undefined}
              className={`flex min-h-11 items-center gap-3 rounded-control px-3 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                dark
                  ? isActive
                    ? "bg-white text-charcoal focus-visible:ring-white/40"
                    : "text-white/85 hover:bg-white/10 focus-visible:ring-white/40"
                  : isActive
                    ? "bg-charcoal text-white focus-visible:ring-charcoal/20"
                    : "text-secondary hover:bg-soft-grey hover:text-primary focus-visible:ring-charcoal/20"
              }`}
              key={label}
              onClick={() => {
                setIsOpen(false);
                onSelect();
              }}
              type="button"
            >
              <Icon aria-hidden="true" className="shrink-0" size={17} />
              {label}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
