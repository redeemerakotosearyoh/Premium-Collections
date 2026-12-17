import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

type LiveControlDrawerProps = {
  children: ReactNode;
  closeOnBackdrop?: boolean;
  id: string;
  focusMode?: boolean;
  isOpen: boolean;
  onClose: () => void;
  panelClassName?: string;
  title: string;
};

export function LiveControlDrawer({
  children,
  closeOnBackdrop = true,
  focusMode = false,
  id,
  isOpen,
  onClose,
  panelClassName,
  title,
}: LiveControlDrawerProps) {
  const panelRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = `${id}-title`;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;

    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;

      const focusableElements = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (element) =>
          element.getAttribute("tabindex") !== "-1" &&
          element.getAttribute("aria-hidden") !== "true" &&
          getComputedStyle(element).visibility !== "hidden" &&
          element.getClientRects().length > 0,
      );
      if (focusableElements.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      const activeElement = document.activeElement;
      if (
        event.shiftKey &&
        (activeElement === firstElement ||
          activeElement === panel ||
          !panel.contains(activeElement))
      ) {
        event.preventDefault();
        lastElement.focus();
      } else if (
        !event.shiftKey &&
        (activeElement === lastElement || !panel.contains(activeElement))
      ) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [id, isOpen]);

  if (!isOpen) return null;

  return createPortal(
    <div
      className={`live-control-drawer${
        focusMode ? " live-control-drawer--focused" : ""
      }`}
    >
      <button
        aria-hidden="true"
        className="live-control-drawer__backdrop"
        onClick={() => {
          if (closeOnBackdrop) onCloseRef.current();
        }}
        tabIndex={-1}
        type="button"
      />
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        className={`live-control-drawer__panel${
          panelClassName ? ` ${panelClassName}` : ""
        }`}
        id={id}
        ref={panelRef}
        role="dialog"
        tabIndex={-1}
      >
        <header className="live-control-drawer__header">
          <h2 className="font-heading text-base font-semibold" id={titleId}>
            {title}
          </h2>
          <button
            aria-label={`Close ${title}`}
            className="live-control-drawer__close"
            onClick={() => onCloseRef.current()}
            ref={closeButtonRef}
            type="button"
          >
            <X aria-hidden="true" size={19} />
          </button>
        </header>
        <div className="live-control-drawer__body">{children}</div>
      </section>
    </div>,
    document.body,
  );
}
