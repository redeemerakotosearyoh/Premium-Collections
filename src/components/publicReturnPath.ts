const returnPathStorageKey = "daavis-live-return-path";

/**
 * Records the public page the user is leaving so page-level back buttons can
 * return to it later. Only customer-facing paths are recorded; business and
 * developer routes are never stored, so no dashboard location can leak into a
 * public back link.
 */
export function recordPublicReturnPath(pathname: string): void {
  if (!isPublicCustomerPath(pathname)) {
    return;
  }
  try {
    window.sessionStorage.setItem(returnPathStorageKey, pathname);
  } catch {
    // Storage may be unavailable (private mode); back navigation then falls back.
  }
}

export function readPublicReturnPath(): string | null {
  try {
    const stored = window.sessionStorage.getItem(returnPathStorageKey);
    return stored && isSafeReturnPath(stored) ? stored : null;
  } catch {
    return null;
  }
}

function isPublicCustomerPath(pathname: string): boolean {
  return (
    !pathname.startsWith("/business") &&
    !pathname.startsWith("/developer") &&
    pathname.startsWith("/")
  );
}

function isSafeReturnPath(value: string): boolean {
  return isPublicCustomerPath(value) && !value.startsWith("//");
}
